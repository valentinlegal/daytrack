import type { APIRequestContext, Page } from '@playwright/test';

import { startTimeAt, weekdaysFrom, writeDay } from './day';
import { doubleClickSlot, expectGridMatchesBase, figures, savedDay, ticketWindow } from './editing';
import { expect, test } from './fixtures';
import { clearSentDay, sendButton } from './send';

/**
 * La journée relue au retour sur l'onglet, comme le calendrier et les favoris : ce qu'un
 * autre onglet y a saisi s'affiche. La fenêtre qui reprend la main compte comme un retour
 * (tests/front/useReturns.test.ts). Ce qu'il advient alors d'une fenêtre ouverte, d'un
 * envoi lancé ailleurs ou d'une relecture en retard se prouve sans navigateur
 * (tests/front/day/useSendToJira.test.tsx, tests/front/day/ObjectiveWindow.test.tsx,
 * tests/front/day/gridCrossings.test.tsx, tests/front/grid/daySession.test.ts).
 *
 * Playwright fait croire à chaque onglet qu'il garde le focus : le retour se joue par
 * l'événement que le navigateur enverrait.
 */

/** Les jours de ce fichier : des jours de semaine de septembre 2022, que nul autre ne prend. */
const workday = weekdaysFrom('2022-09-05');

/** Ouvre le jour d'un parcours, vide. */
async function open(page: Page, request: APIRequestContext, index: number) {
    const date = workday(index);
    await clearSentDay(request, date);
    await writeDay(request, date, []);
    await page.setViewportSize({ width: 1440, height: 900 });
    await startTimeAt(page, date, '18:00');
    await page.goto(`/${date}`);
    await expect(figures(page)).toBeVisible();

    return date;
}

/** Le même jour, dans un autre onglet. */
async function otherTab(page: Page, date: string): Promise<Page> {
    const other = await page.context().newPage();
    await other.setViewportSize({ width: 1440, height: 900 });
    await startTimeAt(other, date, '18:00');
    await other.goto(`/${date}`);
    await expect(figures(other)).toBeVisible();

    return other;
}

/** Le retour sur l'onglet. */
async function comeBack(page: Page): Promise<void> {
    await page.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'));
    });
}

test.describe('la journée relue au retour sur la page', () => {
    test('montre ce qu’un autre onglet y a saisi : le bloc, les chiffres et l’envoi à refaire', async ({
        page,
        request,
    }) => {
        const date = await open(page, request, 2);
        await expect(page.getByText('Aucun ticket pour ce jour')).toBeVisible();

        const other = await otherTab(page, date);
        await doubleClickSlot(other, '09:00');
        const field = ticketWindow(other).getByLabel('Ticket');
        await field.fill('SHOP-482');
        await field.press('Enter');
        await expect(ticketWindow(other)).toHaveCount(0);
        await expect.poll(() => savedDay(request, date)).toMatchObject([{ start: '09:00', ticket: 'SHOP-482' }]);
        await other.close();

        await expect(page.getByText('Aucun ticket pour ce jour')).toBeVisible();
        await comeBack(page);
        await expect(page.getByText('Aucun ticket pour ce jour')).toHaveCount(0);
        await expectGridMatchesBase(page, request, date);
        await expect(figures(page)).toContainText('0h15');
        await expect(sendButton(page)).toHaveAccessibleName('Envoyer sur Jira, journée non envoyée');
    });
});
