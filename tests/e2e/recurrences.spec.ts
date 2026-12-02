import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { addDays, claimDay, startTimeAt, weekdaysFrom, writeDay } from './day';
import {
    blocks,
    clickOutside,
    clickSlot,
    doubleClickSlot,
    expectGridMatchesBase,
    figures,
    lane,
    menu,
    message,
    objectiveButton,
    objectiveWindow,
    openDay,
    openSampleDay,
    rightClickSlot,
    slot,
    ticketWindow,
} from './editing';
import { expect, expectAccessible, expectScreen, OPEN_TOOLTIP, test, THEMES, VIEWPORTS, viewportsOf } from './fixtures';
import {
    arrow,
    dayButton,
    isoWeekday,
    nextWeekday,
    postRecurrence,
    recurrenceBox,
    serverToday,
    times,
    until,
    withdrawRecurrence,
} from './recurrence';
import { SCENARIOS } from './scenarios';

/**
 * La case « Récurrence » de la fenêtre d'un ticket : la créer à la souris, ses refus, la
 * flèche du bloc, la question « quelles fois » et annuler qui rend tout. Les cas limites —
 * jours à venir, envoyés ou fermés, collages, onglet resté ouvert — se prouvent sans
 * navigateur (tests/front/day/grid*.test.tsx, tests/Recurrence/, tests/Api/).
 *
 * L'horloge du serveur ne s'avance pas d'ici : la pose du jour venu se prouve côté serveur
 * (tests/Recurrence/RecurrencePoserTest.php). Les parcours écrivent dans la base de
 * l'application de développement : chaque récurrence y reçoit une fin passée, pour ne
 * jamais rien poser sur un jour à venir du poste.
 *
 * Le navigateur vit en 2016–2017, le serveur à la vraie date : vus du serveur, ces jours sont
 * passés, et les parcours y jouent la branche « jour passé » (DayWriter::changePast). Les
 * branches « aujourd'hui » se prouvent par PHPUnit (tests/Api/RecurrenceApiTest.php) et par le
 * faux serveur de Vitest (tests/front/grid/daySessionRecurrence.test.ts).
 *
 * Seul « quelles fois changer, sur un jour à venir » prend de vrais jours à venir du poste,
 * pour que le serveur y prévoie la récurrence, retirée quand le parcours s'arrête, même s'il
 * échoue. Les captures des jours à venir, elles, se prennent sur des blocs posés d'un jour de
 * 2016, à venir pour le navigateur : à l'écran, une fois prévue et une fois posée ne se
 * distinguent pas.
 */

const day = weekdaysFrom('2017-03-06');

const MORNING = [
    { start: '09:15', end: '09:30', ticket: 'OPS-12', comment: 'Daily' },
    { start: '09:30', end: '11:15', ticket: 'SHOP-482', comment: 'Mapping des colonnes' },
    { start: '12:30', end: '13:30' },
];

/** La question « quelles fois », par son titre. */
function scopeWindow(page: Page, title: string): Locator {
    return page.getByRole('dialog', { name: title });
}

test.describe('quelles fois changer, sur un jour à venir', () => {
    test('modifier puis effacer, cette fois seulement ou avec les suivantes, et annuler rend tout', async ({
        page,
        request,
    }) => {
        const today = serverToday();
        // Vus du serveur : le prochain jeudi, où elle naît, celui qu'on touche, et celui d'après,
        // à 16:15, sous un nom à lui — la base de développement a ses propres récurrences, les
        // lundis, mercredis et vendredis, et l'API ne va pas au-delà du mois suivant. Elle finit
        // avant la quatrième semaine, dont le jeudi revient à recurrence-reshape.spec.ts.
        const first = await claimDay(request, nextWeekday(today, 4, 0));
        const ahead = await claimDay(request, addDays(first, 7));
        const after = await claimDay(request, addDays(first, 14));
        const daily = { start: '16:15', end: '16:30', ticket: 'OPS-12', comment: 'Revue parcours' };
        await postRecurrence(request, first, daily, [4], after);
        const onDay = (text: string) => blocks(page).filter({ hasText: text });
        try {
            await startTimeAt(page, today, '08:00');
            await openDay(page, ahead);
            await expect(onDay('Revue parcours').getByRole('img', { name: 'Revient chaque jeudi' })).toBeVisible();

            // Modifier : la question prend la place de la fenêtre, Retour la rend telle quelle.
            await doubleClickSlot(page, '16:15');
            const window = ticketWindow(page, 'Modifier le ticket');
            await window.getByLabel('Commentaire').fill('Rétro');
            await window.getByRole('button', { name: 'Enregistrer' }).click();
            const modify = scopeWindow(page, 'Modifier une récurrence');
            await expect(modify).toContainText('Revue parcours, jeudi');
            await expect(modify.getByRole('radio', { name: 'Cette fois seulement' })).toBeChecked();
            await expect(modify.getByText('Les fois passées ne changent jamais.')).toBeVisible();
            await expectAccessible(page);
            await modify.getByRole('button', { name: 'Retour' }).click();
            await expect(window.getByLabel('Commentaire')).toHaveValue('Rétro');
            // Le curseur revient au champ qu'on venait de quitter.
            await expect(window.getByLabel('Commentaire')).toBeFocused();
            await window.getByRole('button', { name: 'Enregistrer' }).click();
            await expect(modify.getByRole('radio', { name: 'Cette fois seulement' })).toBeFocused();
            await page.keyboard.press('ArrowDown');
            await expect(modify.getByRole('radio', { name: 'Cette fois et les suivantes' })).toBeChecked();
            await page.keyboard.press('Enter');
            await expect(modify).toBeHidden();
            await expect(onDay('Rétro').getByRole('img', { name: 'Revient chaque jeudi' })).toBeVisible();
            await expectGridMatchesBase(page, request, ahead);
            await page.keyboard.press('ControlOrMeta+z');
            await expect(onDay('Revue parcours').getByRole('img', { name: 'Revient chaque jeudi' })).toBeVisible();
            await expectGridMatchesBase(page, request, ahead);

            // Effacer cette fois seulement : le jeudi d'après le garde.
            await clickSlot(page, '16:15');
            await page.keyboard.press('Delete');
            const erase = scopeWindow(page, 'Effacer une récurrence');
            await erase.getByRole('button', { name: 'Effacer' }).click();
            await expect(erase).toBeHidden();
            await expect(onDay('Revue parcours')).toHaveCount(0);
            await expect(message(page)).toContainText('OPS-12 effacé');
            await page.keyboard.press('ControlOrMeta+z');
            await expect(onDay('Revue parcours')).toHaveCount(1);

            // Échap ferme la question sans rien effacer.
            await clickSlot(page, '16:15');
            await page.keyboard.press('Delete');
            await expect(erase).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(erase).toBeHidden();
            await expect(onDay('Revue parcours')).toHaveCount(1);

            // Effacer avec les suivantes, à la souris : le jeudi d'après le perd aussi.
            await clickSlot(page, '16:15');
            await page.keyboard.press('Delete');
            await erase.getByText('Cette fois et les suivantes').click();
            await erase.getByRole('button', { name: 'Effacer' }).click();
            await expect(onDay('Revue parcours')).toHaveCount(0);
            await expectGridMatchesBase(page, request, ahead);
            await openDay(page, after);
            await expect(onDay('Revue parcours')).toHaveCount(0);
            await openDay(page, ahead);
            await page.keyboard.press('ControlOrMeta+z');
            await expect(onDay('Revue parcours').getByRole('img', { name: 'Revient chaque jeudi' })).toBeVisible();
            await openDay(page, after);
            await expect(onDay('Revue parcours')).toHaveCount(1);
        } finally {
            await withdrawRecurrence(request, first, daily, [4]);
        }
    });
});

test.describe('un jour mis à 0h00 après coup', () => {
    test('perd les blocs de ses récurrences, garde ses autres tickets, et les retrouve en revenant à un objectif', async ({
        page,
        request,
    }) => {
        const date = day(17);
        await writeDay(request, date, MORNING);
        await postRecurrence(request, date, MORNING[0] ?? { start: '', end: '' }, [1, 2, 3, 4, 5], date);
        await startTimeAt(page, date, '15:20');
        await openDay(page, date);
        await expect(arrow(page, 'Revient chaque semaine, du lundi au vendredi')).toHaveCount(1);

        await objectiveButton(page).click();
        const window = objectiveWindow(page);
        await window.getByLabel('Durée à travailler').fill('0h00');
        // Le lecteur d'écran l'entend sans quitter le champ.
        await expect(window.getByRole('status')).toContainText(
            'Daily, posé par une récurrence, sera retiré. Vos autres tickets restent.',
        );
        // Revenir à l'habituel avant d'enregistrer : rien ne sera retiré, la phrase se tait.
        await window.getByRole('button', { name: 'Revenir à 7h30' }).click();
        await expect(window).not.toContainText('sera retiré');
        await window.getByLabel('Durée à travailler').fill('0h00');
        await window.getByRole('button', { name: 'Enregistrer' }).click();
        await expect(window).toBeHidden();

        await expect(arrow(page, 'Revient chaque semaine, du lundi au vendredi')).toHaveCount(0);
        await expect(blocks(page)).toHaveCount(2);
        await expect(objectiveButton(page)).toContainText('0h00');
        await expectGridMatchesBase(page, request, date);

        // Revenir à un objectif la rend, avec sa flèche.
        await objectiveButton(page).click();
        await window.getByRole('button', { name: 'Revenir à 7h30' }).click();
        await window.getByRole('button', { name: 'Enregistrer' }).click();
        await expect(window).toBeHidden();
        await expect(arrow(page, 'Revient chaque semaine, du lundi au vendredi')).toHaveCount(1);
        await expect(blocks(page)).toHaveCount(3);
        await expectGridMatchesBase(page, request, date);
    });
});

test.describe('créer une récurrence', () => {
    test('depuis Nouveau ticket, à la souris : la case déplie les jours, les prochaines fois et la phrase', async ({
        page,
        request,
    }) => {
        const date = day(1);
        await writeDay(request, date, []);
        await startTimeAt(page, date, '08:00');
        await openDay(page, date);

        await doubleClickSlot(page, '09:15');
        const window = ticketWindow(page);
        await window.getByLabel('Ticket').fill('OPS-12');
        await window.getByLabel('Commentaire').fill('Daily');
        const box = recurrenceBox(window);
        await expect(box).not.toBeChecked();
        await expect(window.getByRole('group', { name: 'Jours' })).toBeHidden();

        // Seules la case et son libellé se cliquent, pas le reste de la ligne.
        const row = await box.boundingBox();
        const frame = await window.boundingBox();
        if (row === null || frame === null) {
            throw new Error("La case « Récurrence » n'est pas à l'écran.");
        }
        await page.mouse.click(frame.x + frame.width - 40, row.y + row.height / 2);
        await expect(box).not.toBeChecked();
        await window.getByText('Récurrence', { exact: true }).click();

        await expect(box).toBeChecked();
        // Le jour du bloc — un mardi — est choisi, et seuls les jours travaillés se proposent.
        await expect(dayButton(window, 'Mardi')).toHaveAttribute('aria-pressed', 'true');
        await expect(window.getByRole('group', { name: 'Jours' }).getByRole('button')).toHaveCount(5);
        await expect(times(window)).toHaveCount(5);
        await expect(times(window).first()).toHaveAccessibleName('Mardi 14 mars');
        await expect(window.getByText("Chaque mardi, de 09:15 à 09:30, à partir d'aujourd'hui.")).toBeVisible();
        for (const name of ['Lundi', 'Mercredi', 'Jeudi', 'Vendredi']) {
            await dayButton(window, name).click();
        }
        await expect(
            window.getByText("Chaque semaine, du lundi au vendredi, de 09:15 à 09:30, à partir d'aujourd'hui."),
        ).toBeVisible();
        const end = day(5);
        await until(window).fill(end);
        await expect(times(window)).toHaveCount(4);
        await window.getByRole('button', { name: 'Enregistrer' }).click();

        await expect(window).toBeHidden();
        await expect(arrow(page, 'Revient chaque semaine, du lundi au vendredi')).toBeVisible();
        await expectGridMatchesBase(page, request, date);
        const saved = (await (await request.get(`/api/days/${date}`)).json()) as {
            blocks: { recurrence: string | null }[];
            recurrences: Record<string, { weekdays: number[]; until: string | null; firstDay: string }>;
        };
        const id = saved.blocks[0]?.recurrence ?? '';
        expect(saved.recurrences[id]).toMatchObject({ weekdays: [1, 2, 3, 4, 5], until: end, firstDay: date });
    });

    test('refuse, sous leur champ, aucun jour, une date commencée, une fin avant le bloc', async ({
        page,
        request,
    }) => {
        const date = day(3);
        await writeDay(request, date, MORNING);
        await startTimeAt(page, date, '08:00');
        await openDay(page, date);
        await doubleClickSlot(page, '09:15');
        const window = ticketWindow(page, 'Modifier le ticket');
        await recurrenceBox(window).click();

        // Le jour du bloc, un jeudi, était le seul choisi : sans lui, « Enregistrer » est
        // grisé, Entrée ne fait rien, et seul le clic à côté dit pourquoi.
        await dayButton(window, 'Jeudi').click();
        await expect(window.getByRole('button', { name: 'Enregistrer' })).toHaveAttribute('aria-disabled', 'true');
        await window.getByLabel('Commentaire').press('Enter');
        await expect(window.getByText('Choisissez au moins un jour.')).toBeHidden();
        await clickOutside(page);
        await expect(window.getByText('Choisissez au moins un jour.')).toBeVisible();
        await expect(dayButton(window, 'Lundi')).toBeFocused();
        await expect(window).toBeVisible();

        await dayButton(window, 'Jeudi').click();
        await expect(window.getByText('Choisissez au moins un jour.')).toBeHidden();
        // Une date commencée n'est jamais lue comme « sans fin ».
        await until(window).click();
        await page.keyboard.type('31');
        await window.getByRole('button', { name: 'Enregistrer' }).click();
        await expect(until(window)).toHaveAttribute('aria-invalid', 'true');
        await expect(until(window)).toBeFocused();
        await expect(window.getByText('Complétez la date.')).toBeVisible();
        // Vidé au clavier, le champ n'a plus rien à compléter.
        await page.keyboard.press('Backspace');
        await expect(window.getByText('Complétez la date.')).toBeHidden();
        await expect(until(window)).not.toHaveAttribute('aria-invalid', 'true');
        // De même vidé d'un coup, comme par « Effacer » du calendrier du navigateur.
        await page.keyboard.type('31');
        await window.getByRole('button', { name: 'Enregistrer' }).click();
        await expect(window.getByText('Complétez la date.')).toBeVisible();
        await until(window).fill('');
        await expect(window.getByText('Complétez la date.')).toBeHidden();

        await until(window).fill(day(0));
        await window.getByRole('button', { name: 'Enregistrer' }).click();
        await expect(window.getByText('Choisissez un jour à partir du jeudi 9 mars.')).toBeVisible();
        // Rien n'est parti.
        const saved = (await (await request.get(`/api/days/${date}`)).json()) as { recurrences: object };
        expect(saved.recurrences).toEqual({});
    });
});

test.describe('un bloc qui revient', () => {
    test('d’un jour passé, garde sa case cochée : à la réouverture, après les réglages ou un autre jour', async ({
        page,
        request,
    }) => {
        const date = day(20);
        await writeDay(request, date, MORNING);
        await postRecurrence(request, date, MORNING[0] ?? { start: '', end: '' }, [1, 2, 3, 4, 5], day(21));
        await startTimeAt(page, day(22), '08:00');
        await openDay(page, date);
        const reopened = async () => {
            await doubleClickSlot(page, '09:15');
            const window = ticketWindow(page, 'Modifier le ticket');
            await expect(recurrenceBox(window)).toBeChecked();
            await expect(
                window.getByRole('group', { name: 'Jours' }).getByRole('button', { pressed: true }),
            ).toHaveCount(5);
            await expect(until(window)).toHaveValue(day(21));
            await expect(window.getByText('Ne revient plus.')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(window).toBeHidden();
        };

        await reopened();
        await reopened();
        await page.getByRole('button', { name: 'Réglages' }).click();
        await page.getByRole('link', { name: 'Retour à la journée' }).click();
        await reopened();
        await page.getByRole('button', { name: 'Jour suivant' }).click();
        await page.getByRole('button', { name: 'Jour précédent' }).click();
        await reopened();
        await expect(arrow(page, 'Revient chaque semaine, du lundi au vendredi')).toBeVisible();
    });

    test('décocher la case l’arrête : le bloc reste, sans flèche', async ({ page, request }) => {
        const date = day(9);
        await writeDay(request, date, MORNING);
        await postRecurrence(request, date, MORNING[0] ?? { start: '', end: '' }, [1, 2, 3, 4, 5], day(12));
        await startTimeAt(page, date, '08:00');
        await openDay(page, date);

        await doubleClickSlot(page, '09:15');
        const window = ticketWindow(page, 'Modifier le ticket');
        await expect(recurrenceBox(window)).toBeChecked();
        await expect(dayButton(window, 'Vendredi')).toHaveAttribute('aria-pressed', 'true');
        await recurrenceBox(window).click();
        await clickOutside(page);

        // La question prend la place des champs ; un clic à côté valide le choix d'avance.
        const question = scopeWindow(page, 'Arrêter une récurrence');
        await expect(question.getByRole('radiogroup', { name: 'Quelles fois arrêter' })).toBeVisible();
        await clickOutside(page);
        await expect(question).toBeHidden();
        await expect(blocks(page).filter({ hasText: 'OPS-12' })).toHaveCount(1);
        await expect(arrow(page, 'Revient chaque semaine, du lundi au vendredi')).toBeHidden();
        await expectGridMatchesBase(page, request, date);
    });
});

/**
 * Les états des récurrences, sur la journée d'exemple « en-cours » à 15:20 : la case
 * décochée et cochée dans Nouveau ticket, et la journée où le Daily et le déjeuner
 * reviennent. Chacun a sa capture de référence à 1440 × 900, dans les deux thèmes, et
 * son contrôle d'accessibilité.
 */
const recurrenceDay = weekdaysFrom('2016-03-07');
const ENTRIES = SCENARIOS[0]?.entries ?? [];
const SCREENS: { name: string; reach: (page: Page, request: APIRequestContext, date: string) => Promise<void> }[] = [
    {
        name: 'recurrence-ferme',
        reach: async (page) => {
            await doubleClickSlot(page, '15:15', 140);
            await ticketWindow(page).getByLabel('Ticket').fill('OPS-21');
            await expect(ticketWindow(page).getByText('Revue des alertes de production')).toBeVisible();
        },
    },
    {
        name: 'recurrence',
        reach: async (page) => {
            await doubleClickSlot(page, '15:15', 140);
            await ticketWindow(page).getByLabel('Ticket').fill('OPS-21');
            await expect(ticketWindow(page).getByText('Revue des alertes de production')).toBeVisible();
            await recurrenceBox(ticketWindow(page)).click();
            await expect(times(ticketWindow(page))).toHaveCount(5);
        },
    },
    {
        name: 'recurrence-posee',
        reach: async (page, request, date) => {
            await postRecurrence(
                request,
                date,
                { start: '09:15', end: '09:30', ticket: 'OPS-12', comment: 'Daily' },
                [1, 2, 3, 4, 5],
                date,
            );
            await postRecurrence(request, date, { start: '12:30', end: '13:30' }, [1, 2, 3, 4, 5], date);
            await page.reload();
            await expect(arrow(page, 'Revient chaque semaine, du lundi au vendredi')).toHaveCount(2);
        },
    },
    {
        name: 'recurrence-modifier',
        reach: async (page, request, date) => {
            await postRecurrence(
                request,
                date,
                { start: '09:15', end: '09:30', ticket: 'OPS-12', comment: 'Daily' },
                [1, 2, 3, 4, 5],
                date,
            );
            await page.reload();
            await doubleClickSlot(page, '09:15', 140);
            const window = ticketWindow(page, 'Modifier le ticket');
            await expect(recurrenceBox(window)).toBeChecked();
            await expect(window.getByText('Ne revient plus.')).toBeVisible();
        },
    },
    {
        name: 'recurrence-sans-jour',
        reach: async (page, request, date) => {
            await postRecurrence(
                request,
                date,
                { start: '09:15', end: '09:30', ticket: 'OPS-12', comment: 'Daily' },
                [1, 2, 3, 4, 5],
                date,
            );
            await page.reload();
            await doubleClickSlot(page, '09:15', 140);
            const window = ticketWindow(page, 'Modifier le ticket');
            for (const name of ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi']) {
                await dayButton(window, name).click();
            }
            await clickOutside(page);
            // Le refus pose le curseur sur le premier jour, et la fenêtre amène son message à l'écran.
            await expect(dayButton(window, 'Lundi')).toBeFocused();
            await expect(window.getByText('Choisissez au moins un jour.')).toBeInViewport({ ratio: 1 });
        },
    },
    {
        name: 'recurrence-infobulle',
        reach: async (page, request, date) => {
            await postRecurrence(
                request,
                date,
                { start: '09:15', end: '09:30', ticket: 'OPS-12', comment: 'Daily' },
                [1, 2, 3, 4, 5],
                date,
            );
            await page.reload();
            // Au survol seulement : la flèche n'entre pas dans le parcours au clavier.
            await arrow(page, 'Revient chaque semaine, du lundi au vendredi').hover();
            await expect(
                page.getByRole('tooltip', { name: 'Revient chaque semaine, du lundi au vendredi' }),
            ).toBeVisible();
        },
    },
];

/**
 * La question « quelles fois », après Enregistrer, après Suppr, après Couper et après Coller au
 * bord du Daily, sur des jours de 2016 que le navigateur voit comme aujourd'hui : elle s'y pose,
 * sans qu'on y réponde. Couper et Coller passent par le menu du clic droit, ouvert à 320 px du
 * bord de la colonne : la question s'ouvre sous le quart d'heure visé, à cette hauteur-là.
 */
const scopeDay = weekdaysFrom('2016-09-05');

const SCOPE_SCREENS: { name: string; reach: (page: Page) => Promise<void> }[] = [
    {
        name: 'recurrence-portee',
        reach: async (page) => {
            await doubleClickSlot(page, '09:15', 140);
            const window = ticketWindow(page, 'Modifier le ticket');
            await window.getByLabel('Commentaire').fill('Daily court');
            await window.getByRole('button', { name: 'Enregistrer' }).click();
            await expect(scopeWindow(page, 'Modifier une récurrence')).toBeVisible();
        },
    },
    {
        name: 'recurrence-effacer',
        reach: async (page) => {
            await clickSlot(page, '09:15');
            await page.keyboard.press('Delete');
            await expect(scopeWindow(page, 'Effacer une récurrence')).toBeVisible();
        },
    },
    {
        name: 'recurrence-couper',
        reach: async (page) => {
            await clickSlot(page, '09:15');
            await rightClickSlot(page, '09:15', 320);
            await menu(page).getByRole('menuitem', { name: 'Couper' }).click();
            const cut = scopeWindow(page, 'Couper une récurrence');
            await expect(
                cut.getByText(
                    'Les fois suivantes se déplacent là où vous collez. Les fois passées ne changent jamais.',
                ),
            ).toBeVisible();
            // Le pointeur s'en va : aucun bouton survolé.
            await page.mouse.move(0, 0);
        },
    },
    {
        name: 'recurrence-allonger',
        reach: async (page) => {
            // Le Daily copié, collé juste dessous : la question s'ouvre sur ce qu'on colle.
            await clickSlot(page, '09:15');
            await page.keyboard.press('ControlOrMeta+C');
            await clickSlot(page, '09:30');
            await rightClickSlot(page, '09:30', 320);
            await menu(page).getByRole('menuitem', { name: 'Coller' }).click();
            await expect(scopeWindow(page, 'Allonger une récurrence')).toContainText('de 09:15 à 09:45');
            await page.mouse.move(0, 0);
        },
    },
];

test.describe('la question « quelles fois », à l’écran', () => {
    SCOPE_SCREENS.forEach((screen, s) => {
        viewportsOf().forEach(([v, viewport]) => {
            THEMES.forEach(({ scheme, name }, t) => {
                const date = scopeDay(s * 6 + v * 2 + t);

                test(`${screen.name}, ${String(viewport.width)} × ${String(viewport.height)}, ${name}`, async ({
                    page,
                    request,
                }, testInfo) => {
                    await writeDay(request, date, ENTRIES);
                    await postRecurrence(
                        request,
                        date,
                        { start: '09:15', end: '09:30', ticket: 'OPS-12', comment: 'Daily' },
                        [1, 2, 3, 4, 5],
                        date,
                    );
                    await page.setViewportSize(viewport);
                    await page.emulateMedia({ colorScheme: scheme });
                    await openSampleDay(page, date);

                    await screen.reach(page);
                    await expectScreen(page, testInfo, `${screen.name}-${String(viewport.width)}-${name}.png`);
                    if (viewport.width === 1440) {
                        await expectAccessible(page);
                    }
                });
            });
        });
    });
});

test.describe('la question de Suppr, sur un bloc en bas de l’écran', () => {
    test('passe au-dessus du bloc, entière à l’écran, sa flèche au milieu de la colonne', async ({ page, request }) => {
        // Après les jours des captures de la question ; la récurrence finit le jour même.
        const date = scopeDay(SCOPE_SCREENS.length * VIEWPORTS.length * THEMES.length);
        await writeDay(request, date, []);
        await postRecurrence(
            request,
            date,
            { start: '19:30', end: '19:45', ticket: 'OPS-12', comment: 'Bilan du soir' },
            [1, 2, 3, 4, 5],
            date,
        );
        await page.setViewportSize({ width: 1024, height: 720 });
        await startTimeAt(page, date, '15:20');
        await openDay(page, date);
        // La grille défile jusqu'en bas : le bloc tient dans ses dernières rangées.
        await slot(page, '19:45').evaluate((option) => {
            const region = option.closest('[role="region"]');
            if (region !== null) {
                region.scrollTop = region.scrollHeight;
            }
        });
        const block = blocks(page).filter({ hasText: 'Bilan du soir' });
        await expect(block).toBeInViewport({ ratio: 1 });

        await clickSlot(page, '19:30');
        await page.keyboard.press('Delete');
        const question = scopeWindow(page, 'Effacer une récurrence');
        await expect(question.getByRole('radio', { name: 'Cette fois seulement' })).toBeFocused();
        await expect(question).toBeInViewport({ ratio: 1 });
        // Au-dessus du bloc, flèche vers le bas, faute de place dessous.
        await expect(question).toHaveAttribute('data-side', 'top');
        const shown = await question.boundingBox();
        const aimed = await block.boundingBox();
        expect(shown).not.toBeNull();
        expect(aimed).not.toBeNull();
        expect((shown?.y ?? 0) + (shown?.height ?? 0)).toBeLessThanOrEqual(aimed?.y ?? 0);
        // Au clavier, le milieu de la colonne tient lieu de pointeur : la question s'y centre,
        // à sa propre largeur, et sa flèche y tombe.
        const column = await lane(page).evaluate((element) => {
            const rect = element.getBoundingClientRect();

            return rect.left + element.clientLeft + element.clientWidth / 2;
        });
        const arrowX = await question.evaluate((dialog) => {
            const rect = dialog.lastElementChild?.getBoundingClientRect();

            return rect === undefined ? 0 : rect.left + rect.width / 2;
        });
        expect(Math.abs((shown?.x ?? 0) + (shown?.width ?? 0) / 2 - column)).toBeLessThanOrEqual(1);
        expect(Math.abs(arrowX - column)).toBeLessThanOrEqual(1);

        // Annuler la ferme, sans rien effacer.
        await question.getByRole('button', { name: 'Annuler' }).click();
        await expect(question).toBeHidden();
        await expect(block).toHaveCount(1);
        await expectGridMatchesBase(page, request, date);
    });
});

test.describe('les écrans des récurrences', () => {
    SCREENS.forEach((screen, s) => {
        viewportsOf().forEach(([v, viewport]) => {
            THEMES.forEach(({ scheme, name }, t) => {
                const date = recurrenceDay(s * 6 + v * 2 + t);

                test(`${screen.name}, ${String(viewport.width)} × ${String(viewport.height)}, ${name}`, async ({
                    page,
                    request,
                }, testInfo) => {
                    await writeDay(request, date, ENTRIES);
                    await page.setViewportSize(viewport);
                    await page.emulateMedia({ colorScheme: scheme });
                    await openSampleDay(page, date);

                    await screen.reach(page, request, date);
                    await expectScreen(page, testInfo, `${screen.name}-${String(viewport.width)}-${name}.png`);

                    if (viewport.width === 1440) {
                        // Une infobulle ouverte se pose à la racine de la page, hors des repères.
                        await expectAccessible(page, { exclude: [OPEN_TOOLTIP] });
                    }
                });
            });
        });
    });
});

/**
 * Les jours à venir et les congés : un jour à venir où les récurrences se montrent, un congé
 * à venir où elles ne se posent pas, et la journée en cours qu'on met à 0h00, la fenêtre de
 * l'objectif ouverte. Le jour à venir l'est pour le navigateur, qui vit deux jours avant lui.
 */
const aheadDay = weekdaysFrom('2016-05-02');

/** Ouvre `date` vue depuis `today`, à 15:20, le récapitulatif ouvert, comme la journée d'exemple. */
async function openFrom(page: Page, today: string, date: string): Promise<void> {
    await startTimeAt(page, today, '15:20');
    await page.addInitScript(() => {
        localStorage.setItem('daytrack.recap-open', 'true');
    });
    await page.goto(`/${date}`);
    await expect(figures(page)).toBeVisible();
    if ((page.viewportSize()?.width ?? 1440) < 1280) {
        await page.getByRole('button', { name: 'Afficher le récapitulatif' }).click();
        await page.mouse.move(0, 0);
        await expect(page.getByRole('complementary', { name: 'Récapitulatif' })).toHaveAttribute('data-state', 'open');
    }
}

const DAILY = { start: '09:15', end: '09:30', ticket: 'OPS-12', comment: 'Daily' };
const LUNCH = { start: '12:30', end: '13:30' };

const AHEAD_SCREENS: {
    name: string;
    reach: (page: Page, request: APIRequestContext, date: string) => Promise<void>;
}[] = [
    {
        name: 'recurrence-avenir',
        reach: async (page, request, date) => {
            await writeDay(request, date, [
                { start: '10:00', end: '11:00', ticket: 'SHOP-498', comment: 'Maquette du filtre' },
            ]);
            await postRecurrence(request, date, DAILY, [1, 2, 3, 4, 5], date);
            await postRecurrence(request, date, LUNCH, [1, 2, 3, 4, 5], date);
            await postRecurrence(
                request,
                date,
                { start: '14:00', end: '15:00', ticket: 'OPS-12', comment: 'Rétrospective' },
                [isoWeekday(date)],
                date,
            );
            await openFrom(page, addDays(date, -2), date);
            await expect(arrow(page, 'Revient chaque semaine, du lundi au vendredi')).toHaveCount(2);
            await expect(blocks(page)).toHaveCount(4);
        },
    },
    {
        name: 'recurrence-conge-avenir',
        reach: async (page, request, date) => {
            // Une récurrence y tombe ; le jour, vidé, est mis à 0h00.
            await writeDay(request, date, []);
            await postRecurrence(request, date, DAILY, [1, 2, 3, 4, 5], date);
            await writeDay(request, date, [], 0);
            await openFrom(page, addDays(date, -2), date);
            await expect(page.getByText("Vos récurrences ne s'y posent pas.")).toBeVisible();
        },
    },
    {
        name: 'recurrence-conge-apres',
        reach: async (page, request, date) => {
            await writeDay(request, date, ENTRIES);
            await postRecurrence(request, date, DAILY, [1, 2, 3, 4, 5], date);
            await postRecurrence(request, date, LUNCH, [1, 2, 3, 4, 5], date);
            await postRecurrence(
                request,
                date,
                { start: '13:30', end: '14:00', ticket: 'OPS-12', comment: 'Poker planning' },
                [isoWeekday(date)],
                date,
            );
            await openFrom(page, date, date);
            await objectiveButton(page).click();
            const window = objectiveWindow(page);
            await window.getByLabel('Durée à travailler').fill('0h00');
            await expect(window).toContainText(
                'Daily, la pause et Poker planning, posés par vos récurrences, seront retirés. Vos autres tickets restent.',
            );
        },
    },
];

test.describe('les jours à venir et les congés, à l’écran', () => {
    AHEAD_SCREENS.forEach((screen, s) => {
        viewportsOf().forEach(([v, viewport]) => {
            THEMES.forEach(({ scheme, name }, t) => {
                const date = aheadDay(s * 6 + v * 2 + t);

                test(`${screen.name}, ${String(viewport.width)} × ${String(viewport.height)}, ${name}`, async ({
                    page,
                    request,
                }, testInfo) => {
                    await claimDay(request, date);
                    await page.setViewportSize(viewport);
                    await page.emulateMedia({ colorScheme: scheme });

                    await screen.reach(page, request, date);
                    await expectScreen(page, testInfo, `${screen.name}-${String(viewport.width)}-${name}.png`);

                    if (viewport.width === 1440) {
                        await expectAccessible(page);
                    }
                });
            });
        });
    });
});
