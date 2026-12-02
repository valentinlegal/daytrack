import { describe, expect, it } from 'vitest';

import { type ClosureFacts, closureReason, removedByDayOff, staysOpen } from '../../../assets/day/dayClosure';
import type { DayState } from '../../../assets/grid/day';
import { Grid } from '../../../assets/grid/grid';
import * as Quarter from '../../../assets/grid/quarter';
import { type Recurrence, weekly } from '../../../assets/grid/recurrence';
import { NOTHING_SENT } from '../../../assets/grid/send';
import { gridOf, type Range, rangesOf, readCases } from '../grid/support';

/** Lundi 6 octobre 2025, et le samedi 11. */
const MONDAY = '2025-10-06';
const SATURDAY = '2025-10-11';
const WEEK = [1, 2, 3, 4, 5];

function dayOf(date: string, overrides: Partial<DayState> = {}): DayState {
    return {
        date,
        version: 1,
        objective: 450,
        habitualObjective: 450,
        working: true,
        declaredOff: false,
        workingDays: WEEK,
        grid: Grid.empty(),
        send: NOTHING_SENT,
        recurrences: new Map(),
        recurrencesHeld: false,
        ongoing: new Map(),
        settledAhead: new Set(),
        ...overrides,
    };
}

function facts(overrides: Partial<ClosureFacts>): ClosureFacts {
    return { date: MONDAY, day: null, workingDays: WEEK, daysOff: null, openedAnyway: null, ...overrides };
}

const FILLED = gridOf([['09:00', '10:00', 'work', 'SHOP-482', null]]);

describe('closureReason', () => {
    it('laisse ouvert un jour travaillé, lu ou pas encore', () => {
        expect(closureReason(facts({}))).toBeNull();
        expect(closureReason(facts({ day: dayOf(MONDAY) }))).toBeNull();
    });

    it('ferme un jour que les réglages ne travaillent pas, dès la lecture, et dit lequel', () => {
        const reason = "Samedi n'est pas un jour travaillé.";
        expect(closureReason(facts({ date: SATURDAY }))).toBe(reason);
        expect(closureReason(facts({ date: SATURDAY, day: dayOf(SATURDAY, { working: false, objective: 0 }) }))).toBe(
            reason,
        );
    });

    it('suit la journée lue plutôt que les réglages du chargement : un autre onglet a pu les changer', () => {
        expect(closureReason(facts({ date: SATURDAY, day: dayOf(SATURDAY, { working: true }) }))).toBeNull();
        expect(closureReason(facts({ day: dayOf(MONDAY, { working: false, objective: 0 }) }))).toBe(
            "Lundi n'est pas un jour travaillé.",
        );
    });

    it('ferme un jour mis à 0h00, déjà pendant la lecture quand le calendrier le sait', () => {
        const reason = "Avec un objectif à 0h00, ce jour n'est pas travaillé.";
        expect(closureReason(facts({ daysOff: new Set([MONDAY]) }))).toBe(reason);
        expect(closureReason(facts({ day: dayOf(MONDAY, { declaredOff: true, objective: 0 }) }))).toBe(reason);
        // La journée lue a le dernier mot : remise à 7h30 ailleurs, elle s'ouvre.
        expect(closureReason(facts({ daysOff: new Set([MONDAY]), day: dayOf(MONDAY) }))).toBeNull();
    });

    it('dit le jour non travaillé avant l’objectif à 0h00 quand les deux valent', () => {
        expect(
            closureReason(facts({ date: SATURDAY, day: dayOf(SATURDAY, { working: false, declaredOff: true }) })),
        ).toBe("Samedi n'est pas un jour travaillé.");
    });

    it('laisse ouvert un jour non travaillé qui a une saisie', () => {
        expect(
            closureReason(facts({ date: SATURDAY, day: dayOf(SATURDAY, { working: false, grid: FILLED }) })),
        ).toBeNull();
        expect(closureReason(facts({ day: dayOf(MONDAY, { declaredOff: true, grid: FILLED }) }))).toBeNull();
    });

    it('ouvre « Saisir quand même » pour ce jour-là seulement', () => {
        expect(closureReason(facts({ date: SATURDAY, openedAnyway: SATURDAY }))).toBeNull();
        expect(closureReason(facts({ date: SATURDAY, openedAnyway: '2025-10-12' }))).toBe(
            "Samedi n'est pas un jour travaillé.",
        );
    });

    it('ferme un jour sans réglages qui le travaillent tant qu’il se lit, puis suit la journée lue', () => {
        expect(closureReason(facts({ workingDays: [] }))).toBe("Lundi n'est pas un jour travaillé.");
        expect(closureReason(facts({ workingDays: [], day: dayOf(MONDAY) }))).toBeNull();
    });
});

describe('staysOpen', () => {
    it('garde ouvert un jour vu avec une saisie, pas un jour vide ni en lecture', () => {
        expect(staysOpen(null)).toBe(false);
        expect(staysOpen(dayOf(MONDAY))).toBe(false);
        expect(staysOpen(dayOf(MONDAY, { grid: gridOf([['19:45', '20:00', 'pause', null, null]]) }))).toBe(true);
        expect(staysOpen(dayOf(MONDAY, { grid: FILLED }))).toBe(true);
    });

    it('ne compte pas les blocs de ses récurrences, que le 0h00 retire', () => {
        const daily = {
            id: 'r-daily',
            start: 540,
            end: 570,
            rhythm: weekly([1, 2, 3, 4, 5]),
            firstDay: '2025-10-01',
            until: null,
            content: { kind: 'work', ticket: 'OPS-12', comment: 'Daily' },
        } as const;
        const recurrences = new Map([[daily.id, daily]]);
        const withDaily = gridOf([['09:00', '09:30', 'work', 'OPS-12', 'Daily', daily.id]]);
        const withTicket = gridOf([
            ['09:00', '09:30', 'work', 'OPS-12', 'Daily', daily.id],
            ['14:00', '15:00', 'work', 'SHOP-482', null],
        ]);

        expect(staysOpen(dayOf(MONDAY, { grid: withDaily, recurrences }))).toBe(false);
        expect(staysOpen(dayOf(MONDAY, { grid: withTicket, recurrences }))).toBe(true);
        // Un jour déjà fermé — décoché des réglages, ou à 0h00 — les compte : y effacer le
        // dernier ne le referme pas sous le curseur.
        expect(staysOpen(dayOf(MONDAY, { grid: withDaily, recurrences, working: false }))).toBe(true);
        expect(staysOpen(dayOf(MONDAY, { grid: withDaily, recurrences, declaredOff: true, objective: 0 }))).toBe(true);
    });
});

/** Ce qu'un objectif à 0h00 retire (tests/cases/recurrence-rules.json, « dayOff »). */
interface DayOffCase {
    readonly date: string;
    readonly until: Readonly<Record<string, string>>;
    readonly slots: readonly Range[];
    readonly blocks: readonly Range[];
}

describe('removedByDayOff', () => {
    /** Une récurrence des cas, avec la fin qu'ils lui donnent. */
    const posedBy = (id: string, until: string | null): Recurrence => ({
        id,
        start: 540,
        end: 570,
        rhythm: weekly([1, 2, 3, 4, 5]),
        firstDay: '2026-10-01',
        until,
        content: { kind: 'pause' },
    });

    it.each(readCases('recurrence-rules.json', 'dayOff') as DayOffCase[])(
        '$name, comme le serveur',
        ({ date, until, slots, blocks }) => {
            const day = dayOf(date, {
                grid: gridOf(slots),
                recurrences: new Map(['a', 'b'].map((id) => [id, posedBy(id, until[id] ?? null)])),
            });

            const removed = day.grid.blocks().filter((block) => removedByDayOff(day, block));

            const left = day.grid.with(
                new Map(
                    removed.flatMap(({ start, end }) => Quarter.between(start, end).map((quarter) => [quarter, null])),
                ),
            );
            expect(rangesOf(left)).toEqual(blocks);
        },
    );
});
