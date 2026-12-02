import type { Page } from '@playwright/test';

import { weekdaysFrom, writeDay } from './day';
import { blocks, clickSlot, doubleClickSlot, figures, message, savedDay, ticketWindow } from './editing';
import { expect, refusedWith, test } from './fixtures';

/**
 * Les flèches Précédent et Suivant du navigateur, quand elles ne quittent pas l'écran tout
 * de suite : vers les réglages, elles font comme le bouton Réglages, sans recharger la page ;
 * refusées par des réglages refusés, elles laissent l'historique tel qu'il était. Une
 * fenêtre refusée et un envoi en cours les retiennent de même (tests/e2e/grid-editing.spec.ts,
 * tests/e2e/send.spec.ts).
 */

/** Les jours de ce fichier : des jours de semaine de novembre 2022, que nul autre ne prend. */
const workday = weekdaysFrom('2022-11-07');

test.use({ expectedErrors: [refusedWith(422)] });

/**
 * Retient la page : un rechargement emporterait la marque, et la boîte « Quitter le site ? »
 * ferait échouer le parcours.
 */
async function watchReloads(page: Page): Promise<() => Promise<boolean>> {
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
        dialogs.push(dialog.type());
        void dialog.dismiss();
    });
    await page.evaluate(() => {
        (window as { kept?: boolean }).kept = true;
    });

    return async () => {
        expect(dialogs).toEqual([]);

        return page.evaluate(() => (window as { kept?: boolean }).kept === true);
    };
}

function settingsTitle(page: Page) {
    return page.getByRole('heading', { name: 'Réglages', level: 1 });
}

/** Ouvre ce jour, puis les réglages et « Retour à la journée » : Précédent mène aux réglages. */
async function settingsBehind(page: Page, date: string): Promise<void> {
    await page.goto(`/${date}`);
    await expect(figures(page)).toBeVisible();
    await page.getByRole('button', { name: 'Réglages' }).click();
    await expect(settingsTitle(page)).toBeVisible();
    await page.getByRole('link', { name: 'Retour à la journée' }).click();
    await expect(figures(page)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${date}$`));
}

test.describe('la flèche du navigateur vers les réglages, un ticket en cours de saisie', () => {
    test('enregistre la fenêtre, puis ouvre les réglages sans recharger la page', async ({ page, request }) => {
        const date = workday(0);
        await writeDay(request, date, []);
        await settingsBehind(page, date);
        const kept = await watchReloads(page);

        await doubleClickSlot(page, '09:00');
        await ticketWindow(page).getByLabel('Ticket').fill('SHOP-482');
        await page.goBack();

        await expect(settingsTitle(page)).toBeVisible();
        await expect(page).toHaveURL(/\/reglages$/);
        expect(await kept()).toBe(true);
        expect(await savedDay(request, date)).toMatchObject([{ start: '09:00', end: '09:15', ticket: 'SHOP-482' }]);

        // « Retour à la journée » ramène au jour qu'on a quitté.
        await page.getByRole('link', { name: 'Retour à la journée' }).click();
        await expect(page).toHaveURL(new RegExp(`/${date}$`));
        await expect(page.getByRole('list', { name: 'Saisies du jour' })).toContainText('SHOP-482');
    });
});

test.describe('la flèche du navigateur vers les réglages, un geste en route qui échoue', () => {
    // L'effacement échoue : le navigateur l'écrit dans la console.
    test.use({ expectedErrors: [/the server responded with a status of 500/] });

    test('attend son refus, et garde la journée, qui le dit', async ({ page, request }) => {
        const date = workday(1);
        await writeDay(request, date, [{ start: '09:00', end: '09:15', ticket: 'SHOP-482' }]);
        await settingsBehind(page, date);
        const kept = await watchReloads(page);
        // L'effacement attend qu'on le relâche, puis échoue.
        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        await page.route(`**/api/days/${date}/slots`, async (route) => {
            await held;
            await route.fulfill({ status: 500, body: '' });
        });

        await clickSlot(page, '09:00');
        await page.keyboard.press('Delete');
        await page.goBack();
        // La journée attend l'effacement, comme le bouton Réglages.
        await expect(page.getByRole('button', { name: 'Réglages' })).toHaveAttribute('aria-busy', 'true');
        release();

        await expect(message(page)).toHaveText(/L'enregistrement n'a pas abouti\. Réessayez\./);
        await expect(page).toHaveURL(new RegExp(`/${date}$`));
        await expect(settingsTitle(page)).toHaveCount(0);
        await expect(blocks(page)).toHaveCount(1);
        expect(await kept()).toBe(true);
    });
});

test.describe('depuis les réglages, une flèche refusée', () => {
    test('les garde ouverts, et Précédent mène ensuite où il menait', async ({ page, request }) => {
        const date = workday(9);
        await writeDay(request, date, []);
        await settingsBehind(page, date);
        await page.goBack();
        await expect(settingsTitle(page)).toBeVisible();
        const steps = await page.evaluate(() => history.length);

        // Suivant, vers la journée, refusé par un objectif qui ne tombe pas sur un quart d'heure.
        const objective = page.getByRole('textbox', { name: 'Objectif habituel' });
        await objective.fill('8h10');
        await page.goForward();
        await expect(objective).toHaveAttribute('aria-invalid', 'true');
        await expect(page).toHaveURL(/\/reglages$/);
        expect(await page.evaluate(() => history.length)).toBe(steps);

        // Corrigé, Précédent mène au jour d'avant les réglages, et Suivant deux fois au dernier.
        await objective.fill('8h00');
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`/${date}$`));
        await expect(figures(page)).toBeVisible();
        await page.goForward();
        await expect(settingsTitle(page)).toBeVisible();
        await page.goForward();
        await expect(page).toHaveURL(new RegExp(`/${date}$`));
        await expect(figures(page)).toBeVisible();
    });
});
