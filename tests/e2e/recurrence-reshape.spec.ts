import type { APIRequestContext, Locator, Page } from '@playwright/test';

import { addDays, claimDay, SAME_ORIGIN, shownDay, startTimeAt } from './day';
import { blocks, clickSlot, expectGridMatchesBase, figures, menu, message, openDay, rightClickSlot } from './editing';
import { expect, expectAccessible, test } from './fixtures';
import { isoWeekday, postRecurrence, type Range, recurrenceAt, serverToday } from './recurrence';

/**
 * Couper, allonger et raccourcir un bloc qui revient, dans la grille, à la souris et au
 * clavier : chaque question, annuler et rétablir, récurrence comprise ; coller une récurrence
 * coupée sur un autre créneau ; un effacement au milieu qui ne demande rien. L'autre réponse,
 * un favori déposé ou Nouveau ticket au bord, un créneau qu'une autre récurrence prend, les
 * bords de la journée et un jour passé se prouvent sans navigateur
 * (tests/front/day/gridReshape.test.tsx, tests/front/grid/daySessionReshape.test.ts,
 * tests/Api/RecurrenceHoursTest.php).
 *
 * « Cette fois et les suivantes » change les heures d'une récurrence à partir de cette fois :
 * le serveur ne le fait jamais sur un jour passé. Les parcours prennent donc de vrais jours à
 * venir, le lundi et le jeudi de la quatrième semaine.
 *
 * La version d'un jour à venir suit chaque récurrence qui y tombe, à n'importe quelle heure : née
 * ou retirée par un autre parcours entre le moment où une page lit la journée et son geste
 * suivant, elle fait refuser ce geste comme venu d'un onglet en retard (409). Aucun autre
 * parcours n'en fait donc tomber une ces jours-là : ceux des récurrences prennent les mardis
 * et mercredis, jusqu'à deux mois ou sans fin, et les jeudis des trois premières semaines,
 * qu'elles ne dépassent pas (tests/e2e/recurrences.spec.ts,
 * tests/e2e/recurrence-rhythms.spec.ts). Les parcours de ce fichier passent l'un après l'autre,
 * sur ces deux jours, qu'ils prennent vierges (claimDay), et à des heures où aucun autre parcours
 * ne coche la case « Récurrence » — de 11:00 à 12:00, de 17:00 à 18:00 et de 19:00 à 20:00 : une
 * récurrence de ces jours-là y marquerait « Pris » ses prochaines fois. Chacun retire ses
 * récurrences quand il s'arrête, même s'il échoue. Chacune finit au plus tard un mois après eux.
 *
 * La semaine d'après le second jour peut être au-delà du mois suivant, le dernier que
 * l'application ouvre : ce qui revient ensuite se lit dans les prochaines fois de la fenêtre, et
 * chaque récurrence posée le premier jour revient aussi le second, où la grille le montre.
 */
test.describe.configure({ mode: 'default' });

const WEEKDAY_WORDS = ['', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const MONTH_WORDS = [
    'janvier',
    'février',
    'mars',
    'avril',
    'mai',
    'juin',
    'juillet',
    'août',
    'septembre',
    'octobre',
    'novembre',
    'décembre',
];

/** Un jour tel que la question le dit : « lundi 7 décembre », « mardi 1er juin ». */
function dayWords(date: string): string {
    const number = Number(date.slice(8));

    return `${WEEKDAY_WORDS[isoWeekday(date)] ?? ''} ${number === 1 ? '1er' : String(number)} ${MONTH_WORDS[Number(date.slice(5, 7)) - 1] ?? ''}`;
}

/**
 * Le jour de la semaine ISO `weekday` entre 22 et 28 jours après `today` : il s'ouvre toujours,
 * le dernier jour du mois suivant tombant au plus tôt 28 jours devant (du 31 janvier au 28 février).
 */
function fourthWeek(today: string, weekday: number): string {
    const first = addDays(today, 22);

    return addDays(first, (weekday - isoWeekday(first) + 7) % 7);
}

/** Les deux jours des parcours : le plus tôt et le plus tard du lundi et du jeudi de la quatrième semaine. */
interface Days {
    readonly early: string;
    readonly late: string;
}

/** Prend les deux jours pour le parcours, vierges : un reste d'un parcours interrompu se dit ici. */
async function takeDays(request: APIRequestContext): Promise<Days> {
    const today = serverToday();
    const [early = '', late = ''] = [fourthWeek(today, 1), fourthWeek(today, 4)].sort();
    await claimDay(request, early);
    await claimDay(request, late);

    return { early, late };
}

/**
 * Retire chaque récurrence née sur l'un des deux jours, comme annuler sa création : sa fin
 * revient à la veille de son premier jour, et elle ne tombe plus jamais, même si ce jour-là
 * n'en montre plus rien — une fois détachée « cette fois seulement ». Les jours se vident
 * ensuite (fixtures.ts). Toutes sont essayées, même si l'une refuse.
 */
async function withdrawOurs(request: APIRequestContext, days: Days): Promise<void> {
    const ours = [days.early, days.late];
    const { ongoing } = await shownDay(request, days.early);
    const failures: unknown[] = [];
    for (const [id, rule] of Object.entries(ongoing)) {
        if (!ours.includes(rule.firstDay)) {
            continue;
        }
        try {
            const { version } = await shownDay(request, rule.firstDay);
            const response = await request.patch(`/api/days/${rule.firstDay}/slots`, {
                headers: SAME_ORIGIN,
                data: {
                    version,
                    changes: [],
                    recurrences: [{ recurrence: id, from: rule.until, to: addDays(rule.firstDay, -1) }],
                },
            });
            if (!response.ok()) {
                throw new Error(
                    `L'API ne retire pas la récurrence ${id} : ${String(response.status())} ${await response.text()}`,
                );
            }
        } catch (error) {
            failures.push(error);
        }
    }
    if (failures.length > 0) {
        throw failures[0];
    }
}

/** La question « quelles fois », par son titre. */
function question(page: Page, title: string): Locator {
    return page.getByRole('dialog', { name: title });
}

/** Le bloc qui porte ce texte : son commentaire, sinon son ticket. */
function block(page: Page, text: string): Locator {
    return blocks(page).filter({ hasText: text });
}

/** Revient chaque semaine les deux jours des parcours : le lundi et le jeudi. */
const BOTH = 'Revient chaque semaine, lundi et jeudi';

/** Une récurrence des deux jours, née le premier, qui finit le second. */
async function postBoth(request: APIRequestContext, days: Days, range: Range): Promise<void> {
    await postRecurrence(request, days.early, range, [1, 4], days.late);
}

/** Va au jour d'avant ou d'après, par les flèches de la barre, jusqu'à ce jour-là. */
async function travelTo(page: Page, date: string): Promise<void> {
    for (let left = 10; left > 0 && new URL(page.url()).pathname !== `/${date}`; left -= 1) {
        const shown = new URL(page.url()).pathname;
        await page.getByRole('button', { name: `/${date}` < shown ? 'Jour précédent' : 'Jour suivant' }).click();
        await expect(page).not.toHaveURL(shown);
    }
    await expect(page).toHaveURL(`/${date}`);
    await expect(figures(page)).toBeVisible();
}

/** Ouvre le premier jour, vu d'aujourd'hui à 08:00. */
async function openEarly(page: Page, days: Days): Promise<void> {
    await startTimeAt(page, serverToday(), '08:00');
    await openDay(page, days.early);
}

test.describe('couper un bloc qui revient', () => {
    test('avec les suivantes, au clavier : collé sur un autre créneau, les fois suivantes s’y déplacent ; annuler et rétablir', async ({
        page,
        request,
    }) => {
        const days = await takeDays(request);
        const review = { start: '11:00', end: '11:30', ticket: 'OPS-12', comment: 'Revue de sprint' };
        try {
            await postBoth(request, days, review);
            await openEarly(page, days);
            await expect(block(page, 'Revue de sprint').getByRole('img', { name: BOTH })).toBeVisible();

            // Le bloc entier, au clavier : Ctrl+X pose la question, « Cette fois seulement » choisi.
            await clickSlot(page, '11:00');
            await page.keyboard.press('Shift+ArrowDown');
            await page.keyboard.press('ControlOrMeta+X');
            const cut = question(page, 'Couper une récurrence');
            await expect(cut).toContainText(`Revue de sprint, ${dayWords(days.early)}`);
            await expect(
                cut.getByText(
                    'Les fois suivantes se déplacent là où vous collez. Les fois passées ne changent jamais.',
                ),
            ).toBeVisible();
            await expect(cut.getByRole('radio', { name: 'Cette fois seulement' })).toBeFocused();
            await expect(cut.getByRole('radio', { name: 'Cette fois seulement' })).toBeChecked();
            await expect(cut.getByRole('button', { name: 'Annuler' })).toBeVisible();
            await expectAccessible(page);

            // Échap n'y coupe rien.
            await page.keyboard.press('Escape');
            await expect(cut).toBeHidden();
            await expect(block(page, 'Revue de sprint')).toHaveCount(1);

            await page.keyboard.press('ControlOrMeta+X');
            await expect(cut.getByRole('radio', { name: 'Cette fois seulement' })).toBeFocused();
            await page.keyboard.press('ArrowDown');
            await expect(cut.getByRole('radio', { name: 'Cette fois et les suivantes' })).toBeChecked();
            await page.keyboard.press('Enter');
            await expect(cut).toBeHidden();
            await expect(message(page)).toContainText('OPS-12 coupé');
            await expect(block(page, 'Revue de sprint')).toHaveCount(0);
            await expectGridMatchesBase(page, request, days.early);

            // Collé à 17:00 sur un seul quart d'heure : son bloc à sa longueur, et son rythme.
            await clickSlot(page, '17:00');
            await page.keyboard.press('ControlOrMeta+V');
            const moved = block(page, 'Revue de sprint');
            await expect(moved).toContainText('De 17:00 à 17:30');
            await expect(moved.getByRole('img', { name: BOTH })).toBeVisible();
            await expectGridMatchesBase(page, request, days.early);
            expect(await recurrenceAt(request, days.early, '17:00')).toMatchObject({
                start: '17:00',
                end: '17:30',
                weekdays: [1, 4],
                firstDay: days.early,
                until: days.late,
            });

            // Le collage suivant colle le bloc seul.
            await clickSlot(page, '19:00');
            await page.keyboard.press('ControlOrMeta+V');
            await expect(block(page, 'Revue de sprint')).toHaveCount(2);
            await expect(block(page, 'Revue de sprint').getByRole('img', { name: BOTH })).toHaveCount(1);
            await expectGridMatchesBase(page, request, days.early);

            // Le second jour, la fois suivante est à 17:00, et plus rien à 11:00.
            await travelTo(page, days.late);
            await expect(block(page, 'Revue de sprint')).toHaveCount(1);
            await expect(block(page, 'Revue de sprint')).toContainText('De 17:00 à 17:30');
            await expect(block(page, 'Revue de sprint').getByRole('img', { name: BOTH })).toBeVisible();
            await expectGridMatchesBase(page, request, days.late);

            // Annuler les deux collages puis la coupe rend le bloc à 11:00 ; rétablir refait tout.
            await travelTo(page, days.early);
            await page.keyboard.press('ControlOrMeta+Z');
            await expect(block(page, 'Revue de sprint')).toHaveCount(1);
            await expectGridMatchesBase(page, request, days.early);
            await page.keyboard.press('ControlOrMeta+Z');
            await expect(block(page, 'Revue de sprint')).toHaveCount(0);
            await expectGridMatchesBase(page, request, days.early);
            await page.keyboard.press('ControlOrMeta+Z');
            await expect(block(page, 'Revue de sprint')).toContainText('De 11:00 à 11:30');
            await expect(block(page, 'Revue de sprint').getByRole('img', { name: BOTH })).toBeVisible();
            await expectGridMatchesBase(page, request, days.early);
            expect(await recurrenceAt(request, days.early, '11:00')).toMatchObject({ until: days.late });

            for (let step = 0; step < 3; step += 1) {
                await page.keyboard.press('ControlOrMeta+Shift+Z');
                await expectGridMatchesBase(page, request, days.early);
            }
            await expect(block(page, 'Revue de sprint')).toHaveCount(2);
            await expect(block(page, 'Revue de sprint').first()).toContainText('De 17:00 à 17:30');
            await expect(block(page, 'Revue de sprint').first().getByRole('img', { name: BOTH })).toBeVisible();
            await travelTo(page, days.late);
            await expect(block(page, 'Revue de sprint')).toContainText('De 17:00 à 17:30');
            await expectGridMatchesBase(page, request, days.late);
        } finally {
            await withdrawOurs(request, days);
        }
    });
});

test.describe('allonger un bloc qui revient', () => {
    test('en collant dessous au clavier, puis dessus à la souris, avec les suivantes : un seul bloc à ses nouvelles heures', async ({
        page,
        request,
    }) => {
        const days = await takeDays(request);
        const alerts = { start: '11:15', end: '11:45', ticket: 'OPS-21', comment: 'Revue des alertes' };
        try {
            await postBoth(request, days, alerts);
            await openEarly(page, days);

            // Son premier quart d'heure copié, collé juste dessous : « Allonger une récurrence ».
            await clickSlot(page, '11:15');
            await page.keyboard.press('ControlOrMeta+C');
            await clickSlot(page, '11:45');
            await page.keyboard.press('ControlOrMeta+V');
            const extend = question(page, 'Allonger une récurrence');
            await expect(extend).toContainText(`Revue des alertes, ${dayWords(days.early)}, de 11:15 à 12:00`);
            await expect(extend.getByRole('radio', { name: 'Cette fois seulement' })).toBeFocused();
            await expect(extend.getByRole('button', { name: 'Annuler' })).toBeVisible();
            await expect(extend.getByRole('button', { name: 'Allonger' })).toBeVisible();
            // Rien ne s'écrit tant qu'on n'a pas répondu.
            await expect(block(page, 'Revue des alertes')).toContainText('De 11:15 à 11:45');
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('Enter');
            await expect(extend).toBeHidden();
            await expect(block(page, 'Revue des alertes')).toHaveCount(1);
            await expect(block(page, 'Revue des alertes')).toContainText('De 11:15 à 12:00');
            await expect(block(page, 'Revue des alertes').getByRole('img', { name: BOTH })).toBeVisible();
            // Allonger ne dit rien : le bloc se voit.
            await expect(message(page)).toHaveCount(0);
            await expectGridMatchesBase(page, request, days.early);

            // Dessus, à la souris, par Coller du menu.
            await clickSlot(page, '11:00');
            await rightClickSlot(page, '11:00');
            await menu(page).getByRole('menuitem', { name: 'Coller' }).click();
            await expect(extend).toContainText(`Revue des alertes, ${dayWords(days.early)}, de 11:00 à 12:00`);
            await extend.getByText('Cette fois et les suivantes').click();
            await extend.getByRole('button', { name: 'Allonger' }).click();
            await expect(extend).toBeHidden();
            await expect(block(page, 'Revue des alertes')).toContainText('De 11:00 à 12:00');
            await expectGridMatchesBase(page, request, days.early);
            expect(await recurrenceAt(request, days.early, '11:00')).toMatchObject({
                start: '11:00',
                end: '12:00',
                firstDay: days.early,
                until: days.late,
            });

            // La fois suivante a ses nouvelles heures.
            await travelTo(page, days.late);
            await expect(block(page, 'Revue des alertes')).toContainText('De 11:00 à 12:00');
            await expect(block(page, 'Revue des alertes').getByRole('img', { name: BOTH })).toBeVisible();
            await expectGridMatchesBase(page, request, days.late);

            // Annuler défait les deux, récurrence comprise ; rétablir les refait.
            await travelTo(page, days.early);
            await page.keyboard.press('ControlOrMeta+Z');
            await expect(block(page, 'Revue des alertes')).toContainText('De 11:15 à 12:00');
            await expectGridMatchesBase(page, request, days.early);
            await page.keyboard.press('ControlOrMeta+Z');
            await expect(block(page, 'Revue des alertes')).toContainText('De 11:15 à 11:45');
            await expect(block(page, 'Revue des alertes').getByRole('img', { name: BOTH })).toBeVisible();
            await expectGridMatchesBase(page, request, days.early);
            expect(await recurrenceAt(request, days.early, '11:15')).toMatchObject({ end: '11:45', until: days.late });
            await page.keyboard.press('ControlOrMeta+Shift+Z');
            await page.keyboard.press('ControlOrMeta+Shift+Z');
            await expect(block(page, 'Revue des alertes')).toContainText('De 11:00 à 12:00');
            await expectGridMatchesBase(page, request, days.early);
            await travelTo(page, days.late);
            await expect(block(page, 'Revue des alertes')).toContainText('De 11:00 à 12:00');
        } finally {
            await withdrawOurs(request, days);
        }
    });
});

test.describe('raccourcir un bloc qui revient', () => {
    test('par le bas au clavier, par le haut à la souris, avec les suivantes ; effacer au milieu ne demande rien', async ({
        page,
        request,
    }) => {
        const days = await takeDays(request);
        const security = { start: '17:00', end: '18:00', ticket: 'OPS-21', comment: 'Point sécurité' };
        try {
            await postBoth(request, days, security);
            await openEarly(page, days);

            // Au milieu : coupé en deux cette fois seulement, sans question.
            await clickSlot(page, '17:15');
            await clickSlot(page, '17:30', ['Shift']);
            await page.keyboard.press('Delete');
            await expect(message(page)).toContainText('OPS-21 effacé');
            await expect(page.getByRole('dialog')).toHaveCount(0);
            await expect(block(page, 'Point sécurité')).toHaveCount(2);
            await expectGridMatchesBase(page, request, days.early);
            await page.keyboard.press('ControlOrMeta+Z');
            await expect(block(page, 'Point sécurité')).toHaveCount(1);
            await expect(block(page, 'Point sécurité').getByRole('img', { name: BOTH })).toBeVisible();
            await expectGridMatchesBase(page, request, days.early);

            // Le bas, au clavier.
            await clickSlot(page, '17:45');
            await page.keyboard.press('Delete');
            const shorten = question(page, 'Raccourcir une récurrence');
            await expect(shorten).toContainText(`Point sécurité, ${dayWords(days.early)}, de 17:00 à 17:45`);
            await expect(shorten.getByText('Les fois passées ne changent jamais.')).toBeVisible();
            await expect(shorten.getByRole('button', { name: 'Annuler' })).toBeVisible();
            await expect(shorten.getByRole('radio', { name: 'Cette fois seulement' })).toBeFocused();
            await expectAccessible(page);
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('Enter');
            await expect(shorten).toBeHidden();
            await expect(message(page)).toContainText('OPS-21 effacé');
            await expect(block(page, 'Point sécurité')).toContainText('De 17:00 à 17:45');
            await expect(block(page, 'Point sécurité').getByRole('img', { name: BOTH })).toBeVisible();
            await expectGridMatchesBase(page, request, days.early);

            // Le haut, à la souris, par Effacer du menu.
            await clickSlot(page, '17:00');
            await rightClickSlot(page, '17:00');
            await menu(page).getByRole('menuitem', { name: 'Effacer' }).click();
            await expect(shorten).toContainText(`Point sécurité, ${dayWords(days.early)}, de 17:15 à 17:45`);
            await shorten.getByText('Cette fois et les suivantes').click();
            await shorten.getByRole('button', { name: 'Raccourcir' }).click();
            await expect(shorten).toBeHidden();
            await expect(block(page, 'Point sécurité')).toContainText('De 17:15 à 17:45');
            await expectGridMatchesBase(page, request, days.early);
            expect(await recurrenceAt(request, days.early, '17:15')).toMatchObject({
                start: '17:15',
                end: '17:45',
                until: days.late,
            });

            await travelTo(page, days.late);
            await expect(block(page, 'Point sécurité')).toContainText('De 17:15 à 17:45');
            await expect(block(page, 'Point sécurité').getByRole('img', { name: BOTH })).toBeVisible();
            await expectGridMatchesBase(page, request, days.late);

            await travelTo(page, days.early);
            await page.keyboard.press('ControlOrMeta+Z');
            await expect(block(page, 'Point sécurité')).toContainText('De 17:00 à 17:45');
            await page.keyboard.press('ControlOrMeta+Z');
            await expect(block(page, 'Point sécurité')).toContainText('De 17:00 à 18:00');
            await expect(block(page, 'Point sécurité').getByRole('img', { name: BOTH })).toBeVisible();
            await expectGridMatchesBase(page, request, days.early);
            await page.keyboard.press('ControlOrMeta+Shift+Z');
            await expect(block(page, 'Point sécurité')).toContainText('De 17:00 à 17:45');
            await expectGridMatchesBase(page, request, days.early);
        } finally {
            await withdrawOurs(request, days);
        }
    });
});
