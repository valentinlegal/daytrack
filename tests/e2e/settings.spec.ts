import type { Locator, Page } from '@playwright/test';

import { daysFrom, writeDay } from './day';
import { blocks, clickSlot, dragSlots, message, openDay, openSampleDay, slotPoint, ticketWindow } from './editing';
import { expect, expectAccessible, test } from './fixtures';
import { connectedLine } from './jira';
import { SAMPLE_SETTINGS } from './settings';

/**
 * La page Réglages : les jours travaillés et l'objectif de chacun, la teinte des types et
 * le thème, qui s'appliquent sans bouton ; sa barre qui reste en haut ; et les teintes
 * partout où un ticket s'affiche.
 *
 * Les réglages sont servis à la page (tests/e2e/settings.ts) : aucun parcours ne change
 * ceux de l'application de développement, où tournent les autres en même temps. Ce que
 * le serveur en fait se prouve par ses tests (tests/Api/SettingsApiTest.php).
 */

/** Le jour d'un parcours : `index` jours après le 2 septembre 2024, que les autres parcours ne prennent pas. */
const day = daysFrom('2024-09-02');

const SUPPORT = SAMPLE_SETTINGS.issueTypes[4]?.id ?? '';

/** L'aide des jours travaillés, que le lecteur d'écran dit avec chaque objectif, avant un refus. */
const HELP =
    "Sous chaque jour travaillé, son objectif, hors pauses. Pour une seule date, cliquez sur l'objectif au-dessus de la grille. Les autres jours ne sont jamais marqués incomplets.";

async function openSettings(page: Page): Promise<void> {
    await page.goto('/reglages');
    await expect(page.getByRole('button', { name: 'Teinte de Story, vert' })).toBeVisible();
}

/** Le champ de l'objectif d'un jour, sous son bouton : le lundi, sauf mention. */
function objective(page: Page, day = 'lundi'): Locator {
    return page
        .getByRole('group', { name: 'Objectif de chaque jour travaillé' })
        .getByRole('textbox', { name: `Objectif du ${day}` });
}

function workingDay(page: Page, name: string): Locator {
    return page.getByRole('group', { name: 'Jours travaillés' }).getByRole('button', { name, exact: true });
}

test.describe('les réglages de la journée', () => {
    test('montrent les jours, l’objectif de chacun, les types et le thème, et se lisent au clavier', async ({
        page,
    }) => {
        await openSettings(page);

        for (const name of ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi']) {
            await expect(workingDay(page, name)).toHaveAttribute('aria-pressed', 'true');
        }
        for (const name of ['Samedi', 'Dimanche']) {
            await expect(workingDay(page, name)).toHaveAttribute('aria-pressed', 'false');
        }
        const fields = page.getByRole('group', { name: 'Objectif de chaque jour travaillé' }).getByRole('textbox');
        await expect(fields, 'Un champ sous chaque jour travaillé, aucun sous les autres.').toHaveCount(5);
        for (const [name, value] of [
            ['lundi', '7h30'],
            ['jeudi', '7h30'],
            ['vendredi', '6h30'],
        ] as const) {
            await expect(objective(page, name)).toHaveValue(value);
        }
        await expect(
            objective(page, 'vendredi'),
            'L’aide « hors pauses » est lue avec le champ.',
        ).toHaveAccessibleDescription(HELP);
        await expect(
            page.getByRole('textbox', { name: 'Objectif habituel' }),
            'La ligne d’avant a disparu.',
        ).toHaveCount(0);
        // « de Story », « d'Epic » : le nom de chaque bouton s'élide devant une voyelle.
        await expect(page.getByRole('button', { name: "Teinte d'Epic, violet" })).toBeVisible();
        await expect(page.getByRole('button', { name: /^Teinte d/ })).toHaveText([
            'Vert',
            'Rouge',
            'Bleu',
            'Violet',
            'Cyan',
        ]);
        await expect(page.getByRole('radio', { name: 'Système', exact: true })).toHaveAttribute('aria-checked', 'true');

        await expectAccessible(page);
    });

    test('enregistrent l’objectif d’un jour à chaque ↑ et ↓, sans sortir de 0h00 à 13h00', async ({
        page,
        settingsServer,
    }) => {
        await openSettings(page);

        await objective(page, 'vendredi').focus();
        await page.keyboard.press('ArrowUp');
        await expect(objective(page, 'vendredi')).toHaveValue('6h45');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await expect(objective(page, 'vendredi')).toHaveValue('6h15');
        await expect.poll(() => settingsServer.settings.objectives).toEqual([450, 450, 450, 450, 375, 450, 450]);

        // Aux bornes, la flèche ne change rien, et rien ne part.
        await objective(page).fill('13h');
        await page.keyboard.press('Enter');
        await expect.poll(() => settingsServer.settings.objectives[0]).toBe(780);
        const sent = settingsServer.received.length;
        await page.keyboard.press('ArrowUp');
        await expect(objective(page)).toHaveValue('13h00');
        await objective(page).fill('0');
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowDown');
        await expect(objective(page)).toHaveValue('0h00');
        await expect.poll(() => settingsServer.settings.objectives[0]).toBe(0);
        expect(settingsServer.received.slice(sent)).toEqual(['PUT /api/settings/habitual-objective/1 {"objective":0}']);
    });

    test('enregistrent une durée tapée en quittant le champ, et en refusent une de travers sous la rangée', async ({
        page,
        settingsServer,
    }) => {
        await openSettings(page);

        await objective(page).fill('8h');
        await page.keyboard.press('Tab');
        await expect(objective(page)).toHaveValue('8h00');
        await expect.poll(() => settingsServer.settings.objectives[0]).toBe(480);

        for (const [typed, refusal] of [
            ['8h10', "L'objectif se règle au quart d'heure."],
            ['13h15', "L'objectif va de 0h00 à 13h00."],
            ['huit', 'Indiquez une durée, comme 7h30.'],
        ] as const) {
            await objective(page).fill(typed);
            await page.keyboard.press('Enter');
            await expect(objective(page)).toHaveAttribute('aria-invalid', 'true');
            await expect(objective(page)).toHaveAccessibleDescription(`${HELP} ${refusal}`);
            await expect(objective(page), 'Rien de tapé ne se perd.').toHaveValue(typed);
        }
        expect(settingsServer.settings.objectives[0]).toBe(480);

        // Le refus tient sur une ligne, sous la rangée : il a la largeur de la carte.
        await objective(page).fill('13h15');
        await page.keyboard.press('Enter');
        expect(
            await page.getByText("L'objectif va de 0h00 à 13h00.", { exact: false }).evaluate((node) => {
                const style = getComputedStyle(node);

                return node.getBoundingClientRect().height / Number.parseFloat(style.lineHeight);
            }),
        ).toBeLessThan(1.5);

        // Taper de nouveau efface le refus.
        await objective(page).fill('7h');
        await expect(objective(page)).not.toHaveAttribute('aria-invalid', 'true');

        // ↑ part de la durée refusée, vers le quart d'heure le plus proche.
        await objective(page).fill('8h10');
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowUp');
        await expect(objective(page)).toHaveValue('8h15');
        await expect.poll(() => settingsServer.settings.objectives[0]).toBe(495);
    });

    test('réécrivent une durée acceptée sous sa forme habituelle, en quittant le champ ou par Entrée', async ({
        page,
        settingsServer,
    }) => {
        await openSettings(page);

        for (const [typed, leave, shown, minutes] of [
            ['8', 'Enter', '8h00', 480],
            ['7,5', 'Tab', '7h30', 450],
            ['6:45', 'Enter', '6h45', 405],
            ['7h', 'Tab', '7h00', 420],
        ] as const) {
            await objective(page).fill(typed);
            await page.keyboard.press(leave);
            await expect(objective(page)).toHaveValue(shown);
            await expect.poll(() => settingsServer.settings.objectives[0]).toBe(minutes);
        }

        // La même durée, autrement écrite : elle se réécrit, sans rien envoyer.
        const sent = settingsServer.received.length;
        await objective(page).fill('7');
        await page.keyboard.press('Enter');
        await expect(objective(page)).toHaveValue('7h00');
        await objective(page).fill('7:00');
        await objective(page).blur();
        await expect(objective(page)).toHaveValue('7h00');
        expect(settingsServer.received.slice(sent)).toEqual([]);
    });

    test('ne disent rien quand un réglage s’enregistre : le contrôle montre son nouvel état', async ({
        page,
        settingsServer,
    }) => {
        await openSettings(page);
        await expect(connectedLine(page)).toBeVisible();
        const main = page.getByRole('main');

        await objective(page).fill('8h');
        await page.keyboard.press('Enter');
        await workingDay(page, 'Samedi').click();
        await page.getByRole('button', { name: 'Teinte de Story, vert' }).click();
        await page.getByRole('menu').getByRole('menuitemradio', { name: 'Olive' }).click();
        await page.getByRole('radio', { name: 'Sombre', exact: true }).click();
        await expect.poll(() => settingsServer.received.length).toBe(3);

        await expect(objective(page)).toHaveValue('8h00');
        await expect(workingDay(page, 'Samedi')).toHaveAttribute('aria-pressed', 'true');
        await expect(objective(page, 'samedi'), 'Le samedi coché a son champ, à 7h30.').toHaveValue('7h30');
        await expect(page.getByRole('button', { name: 'Teinte de Story, olive' })).toBeVisible();
        // Ni message, ni « Enregistré » : la seule région qui parle est la ligne d'état de Jira.
        await page.waitForTimeout(300);
        await expect(main.getByRole('alert')).toHaveCount(0);
        // Le message d'une section Jira qu'on quitte garde sa région, vide.
        await expect(main.getByRole('status').filter({ hasText: /./ })).toHaveText([/^Connecté à Jira en tant que/]);
        await expect(main).not.toContainText('Enregistré');
    });

    test('enregistrent par Ctrl/⌘+S une durée tapée, comme Entrée, et disent alors que tout est enregistré', async ({
        page,
        settingsServer,
    }) => {
        await openSettings(page);

        // Refusée, elle le dit sous la rangée, sans autre message.
        await objective(page).fill('8h10');
        await page.keyboard.press('ControlOrMeta+s');
        await expect(objective(page)).toHaveAccessibleDescription(`${HELP} L'objectif se règle au quart d'heure.`);
        await expect(page.getByText('Toutes les modifications sont enregistrées.')).toHaveCount(0);

        await objective(page).fill('8');
        await page.keyboard.press('ControlOrMeta+s');

        await expect(
            page.getByRole('status').filter({ hasText: 'Toutes les modifications sont enregistrées.' }),
        ).toBeVisible();
        await expect(objective(page)).toHaveValue('8h00');
        expect(settingsServer.settings.objectives[0]).toBe(480);
        expect(settingsServer.received, 'Une frappe n’enregistre qu’une fois.').toHaveLength(1);
    });

    test('allument et éteignent chaque jour d’un clic, les sept compris', async ({ page, settingsServer }) => {
        await openSettings(page);

        await workingDay(page, 'Samedi').click();
        await expect(workingDay(page, 'Samedi')).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => settingsServer.settings.workingDays).toEqual([1, 2, 3, 4, 5, 6]);

        // Au clavier : Espace sur le bouton.
        await workingDay(page, 'Samedi').focus();
        await page.keyboard.press('Space');
        await expect(workingDay(page, 'Samedi')).toHaveAttribute('aria-pressed', 'false');
        await expect(objective(page, 'samedi'), 'Un jour décoché n’a pas de champ.').toHaveCount(0);

        for (const name of ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi']) {
            await workingDay(page, name).click();
        }
        await expect.poll(() => settingsServer.settings.workingDays).toEqual([]);
        expect(settingsServer.received.at(-1)).toBe('PUT /api/settings/working-days/5 {"worked":false}');

        // Recoché, le vendredi retrouve son objectif.
        await workingDay(page, 'Vendredi').click();
        await expect(objective(page, 'vendredi')).toHaveValue('6h30');
    });

    test.describe('quand l’enregistrement n’aboutit pas', () => {
        // Le serveur simulé répond 500 : le navigateur l'écrit dans la console.
        test.use({ expectedErrors: [/the server responded with a status of 500/] });

        test('remettent un jour comme il était, et le disent', async ({ page, settingsServer }) => {
            await openSettings(page);

            settingsServer.next = 'fail';
            await workingDay(page, 'Dimanche').click();

            const days = page.getByRole('region', { name: 'Journée' });
            await expect(days.getByRole('alert')).toHaveText("L'enregistrement n'a pas abouti. Réessayez.");
            await expect(workingDay(page, 'Dimanche')).toHaveAttribute('aria-pressed', 'false');

            await workingDay(page, 'Dimanche').click();
            await expect(days.getByRole('alert')).toHaveCount(0);
            await expect.poll(() => settingsServer.settings.workingDays).toEqual([1, 2, 3, 4, 5, 7]);
        });

        test('retiennent sur la page un objectif qui n’a pas pu s’enregistrer, et le réessaient en partant', async ({
            page,
            settingsServer,
        }) => {
            await openSettings(page);

            settingsServer.next = 'fail';
            await objective(page).focus();
            await page.keyboard.press('ArrowUp');
            await expect(objective(page)).toHaveAccessibleDescription(
                `${HELP} L'enregistrement n'a pas abouti. Réessayez.`,
            );
            await expect(objective(page), 'Ce qu’on a choisi reste dans le champ.').toHaveValue('7h45');

            // Partir réessaie ; un nouvel échec retient sur la page, le curseur au champ.
            settingsServer.next = 'fail';
            await page.keyboard.press('Escape');
            await expect(objective(page)).toBeFocused();
            await expect(page).toHaveURL(/\/reglages$/);
            expect(settingsServer.settings.objectives[0]).toBe(450);

            await page.getByRole('link', { name: 'Retour à la journée' }).click();
            await expect(page.getByRole('region', { name: 'Grille de la journée' })).toBeVisible();
            expect(settingsServer.settings.objectives[0]).toBe(465);
        });
    });

    test('ne renvoient pas, d’un onglet resté ouvert, un objectif qu’un autre a changé depuis', async ({
        page,
        settingsServer,
    }) => {
        const other = await page.context().newPage();
        await settingsServer.serve(other);
        await openSettings(page);
        await openSettings(other);

        await objective(page).focus();
        await page.keyboard.press('ArrowUp');
        await expect.poll(() => settingsServer.settings.objectives[0]).toBe(465);
        await objective(other).fill('8h');
        await other.keyboard.press('Enter');
        await expect.poll(() => settingsServer.settings.objectives[0]).toBe(480);

        // Le premier onglet reçoit les réglages à jour avec sa prochaine écriture, puis s'en va.
        await workingDay(page, 'Samedi').click();
        await expect(objective(page)).toHaveValue('8h00');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('region', { name: 'Grille de la journée' })).toBeVisible();

        expect(settingsServer.settings.objectives[0]).toBe(480);
        expect(settingsServer.received.filter((write) => write.includes('habitual-objective'))).toEqual([
            'PUT /api/settings/habitual-objective/1 {"objective":465}',
            'PUT /api/settings/habitual-objective/1 {"objective":480}',
        ]);
        await other.close();
    });
});

test.describe('les teintes des types', () => {
    test('se choisissent dans la grille des douze, à la souris comme au clavier', async ({ page, settingsServer }) => {
        await openSettings(page);
        const button = page.getByRole('button', { name: 'Teinte de Support client, cyan' });

        await button.click();
        const menu = page.getByRole('menu', { name: 'Teinte de Support client' });
        await expect(menu.getByRole('menuitemradio')).toHaveCount(12);
        await expect(menu.getByRole('menuitemradio', { name: 'Cyan' })).toHaveAttribute('aria-checked', 'true');
        await menu.getByRole('menuitemradio', { name: 'Magenta' }).click();

        await expect(page.getByRole('button', { name: 'Teinte de Support client, magenta' })).toBeFocused();
        await expect
            .poll(() => settingsServer.received)
            .toEqual([`PUT /api/settings/issue-types/${SUPPORT} {"color":"magenta"}`]);

        // Au clavier : la teinte qui a le curseur porte l'anneau, les flèches vont dans les
        // deux sens de la grille, Entrée choisit.
        await page.keyboard.press('Enter');
        await expect(menu.getByRole('menuitemradio', { name: 'Magenta' })).toBeFocused();
        await expect(menu.getByRole('menuitemradio', { name: 'Magenta' })).toHaveCSS('outline-style', 'solid');
        await page.keyboard.press('ArrowUp');
        await expect(menu.getByRole('menuitemradio', { name: 'Sarcelle' })).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(menu.getByRole('menuitemradio', { name: 'Cyan' })).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await expect(menu.getByRole('menuitemradio', { name: 'Rose' })).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(
            menu.getByRole('menuitemradio', { name: 'Rose' }),
            'La grille ne s’ouvre pas par le bas.',
        ).toBeFocused();
        await page.keyboard.press('Enter');

        await expect(page.getByRole('button', { name: 'Teinte de Support client, rose' })).toBeVisible();
        await expect.poll(() => settingsServer.settings.issueTypes[4]?.color).toBe('rose');
    });

    test('n’allument que celle sous la souris, sans anneau, aucune entre deux teintes ni dans la marge', async ({
        page,
    }) => {
        // Given : la grille de Story, ouverte à la souris sur sa teinte, Vert, sans anneau.
        await openSettings(page);
        await page.getByRole('button', { name: 'Teinte de Story, vert' }).click();
        const menu = page.getByRole('menu', { name: 'Teinte de Story' });
        const lit = menu.locator('[data-highlighted]');
        await expect(lit).toHaveAccessibleName('Vert');
        await expect(lit).toHaveCSS('outline-style', 'none');

        // When : la souris passe sur Sarcelle, qui s'allume sans anneau, puis au milieu de
        // la grille, entre Sarcelle et Cyan.
        await menu.getByRole('menuitemradio', { name: 'Sarcelle' }).hover();
        await expect(lit).toHaveAccessibleName('Sarcelle');
        await expect(lit).toHaveCSS('outline-style', 'none');
        await menu.hover();

        // Then : aucune teinte ne s'allume, pas plus dans la marge du menu en quittant Cyan.
        await expect(lit).toHaveCount(0);
        await menu.getByRole('menuitemradio', { name: 'Cyan' }).hover();
        await expect(lit).toHaveAccessibleName('Cyan');
        await menu.hover({ position: { x: 4, y: 4 } });
        await expect(lit).toHaveCount(0);
    });

    test('prennent l’anneau dès qu’on passe au clavier, et le perdent dès que la souris bouge', async ({ page }) => {
        // Given : la grille de Bug, ouverte à la souris sur sa teinte, Rouge.
        await openSettings(page);
        await page.getByRole('button', { name: 'Teinte de Bug, rouge' }).click();
        const menu = page.getByRole('menu', { name: 'Teinte de Bug' });
        const lit = menu.locator('[data-highlighted]');
        await expect(lit).toHaveAccessibleName('Rouge');

        // When : une flèche.
        await page.keyboard.press('ArrowRight');

        // Then : Orange a le curseur et l'anneau.
        await expect(lit).toHaveAccessibleName('Orange');
        await expect(lit).toHaveCSS('outline-style', 'solid');

        // When : la souris passe sur Cyan.
        await menu.getByRole('menuitemradio', { name: 'Cyan' }).hover();

        // Then : Cyan a le curseur, sans anneau.
        await expect(lit).toHaveAccessibleName('Cyan');
        await expect(lit).toHaveCSS('outline-style', 'none');
    });

    test('se ferment par Échap sans quitter la page', async ({ page }) => {
        await openSettings(page);

        await page.getByRole('button', { name: 'Teinte de Bug, rouge' }).click();
        await page.keyboard.press('Escape');

        await expect(page.getByRole('menu')).toHaveCount(0);
        await expect(page).toHaveURL(/\/reglages$/);
        await expect(page.getByRole('button', { name: 'Teinte de Bug, rouge' })).toBeFocused();
    });

    test('s’affichent sur les blocs, le récapitulatif, les favoris et l’aperçu de la fenêtre', async ({
        page,
        request,
    }) => {
        const date = day(0);
        await writeDay(request, date, [
            { start: '09:00', end: '10:00', ticket: 'SHOP-482' },
            { start: '10:00', end: '10:30', ticket: 'SHOP-519' },
            { start: '10:30', end: '11:00', ticket: 'OPS-12' },
        ]);
        await openSampleDay(page, date);

        const grid = page.getByRole('region', { name: 'Grille de la journée' });
        await expect(grid.locator('li[data-color]')).toHaveCount(3);
        expect(
            await grid.locator('li[data-color]').evaluateAll((items) => items.map((item) => item.dataset.color)),
        ).toEqual(['vert', 'rouge', 'bleu']);
        const recap = page.getByRole('complementary', { name: 'Récapitulatif' });
        await expect(recap.locator('li[data-color="vert"]')).toContainText('SHOP-482');
        const favorites = page.getByRole('complementary', { name: 'Favoris et calendrier' });
        await expect(favorites.locator('[data-color="violet"]')).toContainText('SHOP-377');

        // Un favori qu'on glisse : la zone de dépôt prend sa teinte. Le calendrier, sous la
        // liste, ne lui laisse pas la place de tous les montrer : celui-ci défile à la vue.
        await favorites.getByText('SHOP-377').scrollIntoViewIfNeeded();
        const card = await favorites.getByText('SHOP-377').boundingBox();
        if (card === null) {
            throw new Error('Le favori n’est pas à l’écran.');
        }
        await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
        await page.mouse.down();
        const target = await slotPoint(page, '14:00');
        await page.mouse.move(target.x, target.y, { steps: 8 });
        await expect(page.getByText('14:00 à 14:15', { exact: true })).toHaveAttribute('data-color', 'violet');
        await page.keyboard.press('Escape');
        await page.mouse.up();

        // Nouveau ticket : l'aperçu, à la teinte du type.
        await dragSlots(page, '15:00', '15:15');
        await page.keyboard.press('Enter');
        await ticketWindow(page).getByLabel('Ticket').fill('SHOP-498');
        await expect(ticketWindow(page).locator('.ticket-preview')).toHaveAttribute('data-color', 'vert');
        await page.keyboard.press('Escape');
    });
});

test.describe('un type au nom long', () => {
    const LONG = 'Demande de changement soumise au comité d’architecture et à la direction technique du groupe';
    const UNBROKEN = 'x'.repeat(70);

    test.use({
        settings: {
            ...SAMPLE_SETTINGS,
            issueTypes: [
                { id: '0199a3c4-0000-7000-8000-000000000011', name: LONG, color: 'ambre' },
                { id: '0199a3c4-0000-7000-8000-000000000012', name: UNBROKEN, color: 'cyan' },
                ...SAMPLE_SETTINGS.issueTypes,
            ],
        },
    });

    for (const [name, label] of [
        [LONG, `Teinte de ${LONG}, ambre`],
        [UNBROKEN, `Teinte de ${UNBROKEN}, cyan`],
    ] as const) {
        test(`reste dans son cadre : ${name.slice(0, 12)}…`, async ({ page }) => {
            await openSettings(page);
            const preview = page.getByText(name, { exact: true });
            const button = page.getByRole('button', { name: label });
            const row = preview.locator('..');
            const [previewBox, buttonBox, rowBox, shortBox] = await Promise.all([
                preview.boundingBox(),
                button.boundingBox(),
                row.boundingBox(),
                page.getByText('Story', { exact: true }).boundingBox(),
            ]);
            if (previewBox === null || buttonBox === null || rowBox === null || shortBox === null) {
                throw new Error('La ligne du type ne se mesure pas.');
            }

            // À la ligne, la ligne grandit : ni coupé, ni sur le bouton, ni sur les voisines.
            expect(previewBox.height).toBeGreaterThan(shortBox.height);
            expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(buttonBox.x);
            expect(previewBox.y).toBeGreaterThanOrEqual(rowBox.y);
            expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
            expect(await preview.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
            // Le bouton reste centré sur la ligne.
            expect(Math.abs(buttonBox.y + buttonBox.height / 2 - (rowBox.y + rowBox.height / 2))).toBeLessThanOrEqual(
                1,
            );
        });
    }
});

test.describe('le thème', () => {
    test('se pose dès le choix, se garde au rechargement, et suit le système quand on le lui demande', async ({
        page,
    }) => {
        await page.emulateMedia({ colorScheme: 'light' });
        await openSettings(page);
        const html = page.locator('html');

        await page.getByRole('radio', { name: 'Sombre' }).click();
        await expect(html).toHaveAttribute('data-theme', 'dark');

        await page.reload();
        await expect(html).toHaveAttribute('data-theme', 'dark');
        await expect(page.getByRole('radio', { name: 'Sombre' })).toHaveAttribute('aria-checked', 'true');

        // Les flèches parcourent le choix, comme dans tout groupe de boutons radio.
        await page.getByRole('radio', { name: 'Sombre' }).focus();
        await page.keyboard.press('ArrowRight');
        await expect(page.getByRole('radio', { name: 'Système', exact: true })).toHaveAttribute('aria-checked', 'true');
        await expect(html).toHaveAttribute('data-theme', 'light');
        await page.emulateMedia({ colorScheme: 'dark' });
        await expect(html).toHaveAttribute('data-theme', 'dark');

        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ArrowLeft');
        await expect(page.getByRole('radio', { name: 'Clair' })).toHaveAttribute('aria-checked', 'true');
        await expect(html).toHaveAttribute('data-theme', 'light');
    });
});

test.describe('l’objectif habituel dans la journée', () => {
    test.use({ settings: { ...SAMPLE_SETTINGS, objectives: [405, 405, 405, 405, 390, 405, 405] } });

    test('se relit à l’ouverture de la fenêtre Objectif du jour, celui de son jour de la semaine', async ({
        page,
        request,
    }) => {
        // Le 6 septembre 2024 est un vendredi.
        const friday = day(4);
        await writeDay(request, friday, [{ start: '09:00', end: '10:00', ticket: 'SHOP-482' }]);
        await openSampleDay(page, friday);

        // La journée s'est lue avec l'habituel du serveur ; les réglages, entre-temps, disent 6h30 le vendredi.
        await page.getByRole('button', { name: /^Objectif du jour, / }).click();

        await expect(page.getByRole('button', { name: 'Revenir à 6h30' })).toBeVisible();
    });
});

test.describe('la page Réglages', () => {
    test('garde sa barre en haut quand elle défile, et ramène au jour par elle', async ({ page }) => {
        const date = day(2);
        await page.setViewportSize({ width: 1024, height: 720 });
        await page.goto(`/${date}`);
        await page.getByRole('button', { name: 'Réglages' }).click();
        await expect(page.getByRole('button', { name: 'Teinte de Story, vert' })).toBeVisible();

        await page.locator('footer').scrollIntoViewIfNeeded();

        const bar = page.getByRole('banner');
        expect((await bar.boundingBox())?.y).toBe(0);
        // Les sections passent dessous.
        await page.getByRole('link', { name: 'Retour à la journée' }).click();
        await expect(page).toHaveURL(new RegExp(`/${date}$`));
    });

    test('enregistre ce qui part encore avant de rouvrir la journée, qui le lit ensuite', async ({
        page,
        settingsServer,
    }) => {
        const date = day(3);
        await page.goto(`/${date}`);
        await page.getByRole('button', { name: 'Réglages' }).click();
        await expect(objective(page)).toHaveValue('7h30');
        settingsServer.delay = 800;
        const order: string[] = [];
        page.on('response', (response) => {
            const path = new URL(response.url()).pathname;
            if (path.startsWith('/api/settings/') || path === `/api/days/${date}`) {
                order.push(path);
            }
        });

        // Une durée tapée, pas encore partie : Échap l'enregistre, puis ramène au jour.
        await objective(page).fill('8h');
        await page.keyboard.press('Escape');

        await expect(page.getByRole('region', { name: 'Grille de la journée' })).toBeVisible();
        await expect.poll(() => order).toEqual(['/api/settings/habitual-objective/1', `/api/days/${date}`]);
        expect(settingsServer.settings.objectives[0]).toBe(480);
    });

    test('retient sur la page une durée refusée, son message sous la rangée', async ({ page, settingsServer }) => {
        await openSettings(page);

        await objective(page).fill('8h10');
        await page.keyboard.press('Escape');

        await expect(page).toHaveURL(/\/reglages$/);
        await expect(objective(page)).toBeFocused();
        await expect(objective(page)).toHaveAccessibleDescription(`${HELP} L'objectif se règle au quart d'heure.`);
        expect(settingsServer.received).toEqual([]);
    });

    test('porte la version installée et le lien vers le dépôt, dans un nouvel onglet', async ({ page }) => {
        await openSettings(page);
        const footer = page.locator('footer');

        await expect(footer.getByText(/^DayTrack \d+\.\d+\.\d+$/)).toBeVisible();
        await expect(footer.getByText(/^© 2026(-\d{4})? Valentin Le Gal$/)).toBeVisible();
        const github = footer.getByRole('link', { name: 'GitHub, dans un nouvel onglet' });
        await expect(github).toHaveAttribute('href', 'https://github.com/valentinlegal/daytrack');
        await expect(github).toHaveAttribute('target', '_blank');
        await expect(github).toHaveAttribute('rel', 'noopener');
    });

    test.describe('le message du serveur MCP', () => {
        const MESSAGE =
            'Ajoutez un serveur MCP nommé «\u{a0}daytrack\u{a0}», pour tous mes projets. Il se lance avec\u{a0}: docker exec -i daytrack php bin/console mcp:server daytrack';

        test.describe('que le navigateur copie', () => {
            test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

            test('se copie tel qu’il s’affiche, et le README est à un clic', async ({ page }) => {
                await openSettings(page);
                const section = page.getByRole('region', { name: 'Serveur MCP' });

                await section.getByRole('button', { name: 'Copier le message' }).click();

                await expect(section.getByRole('button', { name: 'Message copié' })).toBeVisible();
                await expect(section.getByRole('status')).toHaveText('Message copié');
                expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(MESSAGE);
                await expect(section.getByText(MESSAGE)).toBeVisible();
                await expect(section.getByRole('button', { name: 'Copier le message' })).toBeVisible();
                const readme = section.getByRole('link', { name: 'le README, dans un nouvel onglet' });
                await expect(readme).toHaveAttribute(
                    'href',
                    'https://github.com/valentinlegal/daytrack#aller-plus-loin',
                );
            });
        });

        test('reste à sélectionner quand le navigateur refuse de le copier', async ({ page }) => {
            await page.addInitScript(() => {
                navigator.clipboard.writeText = () => Promise.reject(new Error('Refusé'));
            });
            await openSettings(page);

            await page.getByRole('button', { name: 'Copier le message' }).click();

            await expect(page.getByText('Copie impossible : sélectionnez le message à la main.')).toBeVisible();
            await page.getByText('Ajoutez un serveur MCP').click();
            expect(await page.evaluate(() => getSelection()?.toString())).toBe(MESSAGE);
        });
    });

    test.describe('ouverte pendant qu’un geste de la journée s’enregistre', () => {
        // L'effacement échoue : le navigateur l'écrit dans la console.
        test.use({ expectedErrors: [/the server responded with a status of 500/] });

        test('attend son refus, et garde la journée, qui le dit', async ({ page, request }) => {
            const date = day(1);
            await writeDay(request, date, [{ start: '09:00', end: '09:15', ticket: 'SHOP-482' }]);
            await openDay(page, date);
            // L'effacement attend qu'on le relâche, puis échoue.
            let release: () => void = () => undefined;
            const held = new Promise<void>((resolve) => {
                release = resolve;
            });
            await page.route(`**/api/days/${date}/slots`, async (route) => {
                await held;
                await route.fulfill({ status: 500, body: '' });
            });
            const settings = page.getByRole('button', { name: 'Réglages' });

            await clickSlot(page, '09:00');
            await page.keyboard.press('Delete');
            await settings.click();

            // Le bouton attend, le curseur d'attente dessus, puis la journée dit le refus.
            await expect(settings).toHaveAttribute('aria-busy', 'true');
            release();
            await expect(message(page)).toHaveText(/L'enregistrement n'a pas abouti\. Réessayez\./);
            await expect(settings).not.toHaveAttribute('aria-busy');
            await expect(page).toHaveURL(new RegExp(`/${date}$`));
            await expect(blocks(page)).toHaveCount(1);
        });
    });
});
