import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { APIRequestContext, Page } from '@playwright/test';

import { claimDay, SAME_ORIGIN, shownDay, weekdaysFrom, writeDay } from './day';
import { doubleClickSlot, openDay, savedDay, ticketWindow } from './editing';
import { expect, test } from './fixtures';

/**
 * Les jours qu'un parcours écrit se vident quand il s'arrête, même quand il échoue, qu'il
 * les ait posés par l'API ou que sa page les ait écrits ; deux parcours qui pourraient
 * tourner ensemble ne prennent jamais le même jour ; et un parcours ne prend qu'un jour
 * vierge, avant que sa page n'y écrive (tests/e2e/day.ts, tests/e2e/fixtures.ts).
 *
 * Des jours de juin 2019, que les autres parcours ne prennent pas.
 */
test.describe.configure({ mode: 'serial' });

const workday = weekdaysFrom('2019-06-03');
const BY_API = workday(0);
const BY_PAGE = workday(1);
/** Des jours remplis hors des parcours, comme ceux de la base de développement. */
const LIVED = workday(3);
const OFF = workday(4);
const SHORT = workday(5);
/** Un jour que la page écrit sans que son parcours l'ait pris. */
const UNTAKEN = workday(6);

/** Toute la journée, vidée sans prendre le jour. */
const EMPTY = [{ start: '07:00', end: '20:00', kind: 'empty' }];

/** Le premier parcours est allé jusqu'à son échec voulu, ses deux jours remplis. */
let filledBeforeFailing = false;

test('un parcours qui échoue après avoir écrit ses jours, par l’API et par un geste de sa page', async ({
    page,
    request,
}) => {
    test.fail(true, 'Il échoue exprès : le suivant vérifie que ses jours sont vides.');

    await writeDay(request, BY_API, [{ start: '09:00', end: '10:00', ticket: 'ESSAI-1' }], 120);
    // Pris sans rien y poser : la page y écrit elle-même, par un geste.
    await claimDay(request, BY_PAGE);
    await writeByPage(page, request, BY_PAGE);
    expect(await savedDay(request, BY_API)).toHaveLength(1);
    filledBeforeFailing = true;

    expect('le parcours', 'échoue ici, ses jours encore remplis').toBe('vide');
});

test('ses jours sont vides, et leur objectif est l’habituel', async ({ request }) => {
    expect(filledBeforeFailing, 'le parcours d’avant a rempli ses jours avant d’échouer').toBe(true);
    for (const date of [BY_API, BY_PAGE]) {
        expect(await savedDay(request, date), date).toEqual([]);
        const day = (await (await request.get(`/api/days/${date}`)).json()) as {
            objective: number;
            habitualObjective: number;
        };
        expect(day.objective, date).toBe(day.habitualObjective);
    }
});

test('un parcours suivant du même fichier qui reprend un de ces jours', async ({ request }) => {
    await writeDay(request, BY_API, [{ start: '11:00', end: '11:30', ticket: 'ESSAI-1' }]);
    expect(await savedDay(request, BY_API)).toHaveLength(1);
});

test('le vide aussi en partant', async ({ request }) => {
    expect(await savedDay(request, BY_API)).toEqual([]);
});

test('un jour déjà pris par un parcours qui peut tourner en même temps se refuse', async ({ request }) => {
    const date = workday(2);
    const claims = process.env.E2E_DAY_CLAIMS ?? '';
    writeFileSync(join(claims, `${date} un-autre-parcours`), 'autre.spec.ts › un parcours d’un autre fichier');

    await expect(claimDay(request, date)).rejects.toThrow(
        `Le ${date} est pris par plusieurs parcours : autre.spec.ts › un parcours d’un autre fichier ; claimed-days.spec.ts.`,
    );
});

test('un jour qui porte une saisie, un congé ou un objectif choisi se refuse, avant que le parcours n’y écrive', async ({
    request,
}) => {
    await writeOutside(request, LIVED, [
        { start: '09:00', end: '10:00', kind: 'work', ticket: 'ESSAI-1', comment: null },
    ]);
    await chooseOutside(request, OFF, 0);
    await chooseOutside(request, SHORT, 360);

    await expect(writeDay(request, LIVED, [])).rejects.toThrow(`Le ${LIVED} n'est pas vierge : 09:00–10:00 ESSAI-1.`);
    await expect(claimDay(request, OFF)).rejects.toThrow(`Le ${OFF} n'est pas vierge : un congé.`);
    await expect(claimDay(request, SHORT)).rejects.toThrow(`Le ${SHORT} n'est pas vierge : un objectif de 6h00.`);
});

test('le ménage du parcours refusé n’y a rien touché', async ({ request }) => {
    try {
        expect(await savedDay(request, LIVED)).toEqual([
            { start: '09:00', end: '10:00', kind: 'work', ticket: 'ESSAI-1', comment: null },
        ]);
        expect((await shownDay(request, OFF)).declaredOff).toBe(true);
        expect((await shownDay(request, SHORT)).objective).toBe(360);
    } finally {
        await writeOutside(request, LIVED, EMPTY);
        await chooseOutside(request, OFF, (await shownDay(request, OFF)).habitualObjective);
        await chooseOutside(request, SHORT, (await shownDay(request, SHORT)).habitualObjective);
    }
});

test('une page qui écrit un jour que son parcours n’a pas pris le fait échouer', async ({ page, request }) => {
    test.fail(true, 'Il échoue exprès, en partant : le suivant vérifie que ce jour ne se vide pas.');

    await writeByPage(page, request, UNTAKEN);
});

test('ce jour, que rien n’a vérifié vierge, ne se vide pas', async ({ request }) => {
    try {
        expect(await savedDay(request, UNTAKEN)).toHaveLength(1);
    } finally {
        await writeOutside(request, UNTAKEN, EMPTY);
    }
});

/** Pose ESSAI-2 à 14:00 par un geste de la page. */
async function writeByPage(page: Page, request: APIRequestContext, date: string): Promise<void> {
    await openDay(page, date);
    await doubleClickSlot(page, '14:00');
    const window = ticketWindow(page);
    await window.getByLabel('Ticket').fill('ESSAI-2');
    await window.getByLabel('Ticket').press('Enter');
    await expect(window).toHaveCount(0);
    await expect.poll(() => savedDay(request, date)).toHaveLength(1);
}

/** Écrit ces créneaux sans prendre le jour : le ménage des parcours ne le connaît pas. */
async function writeOutside(request: APIRequestContext, date: string, changes: object[]): Promise<void> {
    const { version } = await shownDay(request, date);
    const response = await request.patch(`/api/days/${date}/slots`, {
        headers: SAME_ORIGIN,
        data: { version, changes },
    });
    expect(response.ok(), await response.text()).toBe(true);
}

/** Pose cet objectif sans prendre le jour. */
async function chooseOutside(request: APIRequestContext, date: string, objective: number): Promise<void> {
    const { version } = await shownDay(request, date);
    const response = await request.put(`/api/days/${date}/objective`, {
        headers: SAME_ORIGIN,
        data: { version, objective },
    });
    expect(response.ok(), await response.text()).toBe(true);
}
