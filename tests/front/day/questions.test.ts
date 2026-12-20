import { describe, expect, it } from 'vitest';

import { addDays, isoWeekday, isWorkingDay } from '../../../assets/day/calendar';
import { closureReason } from '../../../assets/day/dayClosure';
import {
    eraseAction,
    gestureExtension,
    initialRecurrence,
    recurrenceAction,
    selectionErase,
    selectionShorten,
} from '../../../assets/day/recurrenceDraft';
import type { QuarterChanges } from '../../../assets/grid/changes';
import type { DayState } from '../../../assets/grid/day';
import {
    type EntryAction,
    type EntryTarget,
    partTarget,
    pauseEntry,
    replacedBy,
    saveEntry,
    targetAt,
} from '../../../assets/grid/entry';
import type { Cell } from '../../../assets/grid/grid';
import * as Quarter from '../../../assets/grid/quarter';
import { detach, type Recurrence, weekly } from '../../../assets/grid/recurrence';
import { selectQuarters } from '../../../assets/grid/selection';
import { NOTHING_SENT } from '../../../assets/grid/send';
import {
    type Change,
    changesOf,
    contentOf,
    gridOf,
    minutes,
    type Range,
    rangesOf,
    readCases,
    withPlanned,
} from '../grid/support';

const TODAY = '2026-10-06';
const WEEK = [1, 2, 3, 4, 5];

/** Un cas de tests/cases/questions.json, que les outils du client MCP rejouent aussi. */
interface QuestionCase {
    readonly name: string;
    readonly date: string;
    readonly objective?: number;
    readonly slots: readonly Range[];
    readonly recurrences: readonly Range[];
    readonly gesture: keyof typeof GESTURES;
    readonly changes: readonly Change[];
    readonly questions: readonly string[];
    readonly once: readonly Range[];
}

/** Ce que fait un geste de l'écran : la question qu'il ouvre, s'il en ouvre une, et ce qu'il écrit. */
type Gesture = (
    day: DayState,
    changes: QuarterChanges,
) => { readonly action: EntryAction; readonly replaces?: boolean };

const GESTURES = {
    edit: (day, changes) => {
        const target = blockOf(day, changes);
        const initial = initialRecurrence(target, day);

        return {
            action: recurrenceAction(saveEntry(target, typed(changes)), target, initial, initial, day, TODAY),
        };
    },
    trash: (day, changes) => ({ action: eraseAction(blockOf(day, changes), day, TODAY) }),
    part: (day, changes) => {
        const target = partTarget(day.grid, selectQuarters(changes.keys()));
        if (target === null) {
            throw new Error('Cette sélection ne se modifie pas.');
        }

        return { action: recurrenceAction(saveEntry(target, typed(changes)), target, null, null, day, TODAY) };
    },
    new: (day, changes) => {
        const target: EntryTarget = { kind: 'new', quarters: [...changes.keys()] };

        return { action: written(changes), replaces: replacedBy(day.grid, target) !== null };
    },
    clear: (day, changes) => {
        const quarters = [...changes.keys()];
        const asked = selectionErase(day, quarters, TODAY) ?? selectionShorten(day, quarters, TODAY);

        return { action: asked?.action ?? written(changes) };
    },
    paste: (day, changes) => ({
        action: gestureExtension(day, changes, TODAY, 'paste')?.action ?? written(changes),
    }),
    pause: (day, changes) => ({ action: pauseEntry(blockOf(day, changes)) }),
} satisfies Record<string, Gesture>;

describe('les questions avant un geste, sur les cas que le serveur MCP rejoue', () => {
    it.each(readCases('questions.json') as QuestionCase[])('$name', (shared) => {
        const day = dayOf(shared);
        const changes = changesOf(shared.changes);

        const { action, replaces }: ReturnType<Gesture> = GESTURES[shared.gesture](day, changes);

        const closed = closureReason({
            date: day.date,
            day,
            workingDays: WEEK,
            daysOff: null,
            openedAnyway: null,
        });
        expect([
            ...(closed === null ? [] : [closed]),
            ...(replaces === true ? ['replace'] : []),
            ...(action.kind === 'ask' ? ['scope'] : []),
        ]).toEqual(shared.questions);
        // D'un jour passé, la fenêtre d'un bloc qui revient enregistre aussi sa récurrence, qui ne
        // change qu'à partir de demain : ce jour-là, seul ce qu'elle écrit compte.
        const once = action.kind === 'ask' ? action.once : action;
        const writes = 'changes' in once ? once.changes : new Map<number, Cell>();
        expect(rangesOf(day.grid.with(detach(day.grid, writes)))).toEqual(shared.once);
    });
});

/** La journée d'un cas : ce qui y est saisi, et ses récurrences autour, nées la semaine d'avant. */
function dayOf({ date, objective = 450, slots, recurrences }: QuestionCase): DayState {
    const posed = recurrences.map((range): Recurrence => ({
        id: range[5] ?? '',
        start: minutes(range[0]),
        end: minutes(range[1]),
        rhythm: weekly([isoWeekday(date)]),
        firstDay: addDays(date, -7),
        until: null,
        content: contentOf(range),
    }));

    return {
        date,
        version: 1,
        objective,
        habitualObjective: 450,
        working: isWorkingDay(date, WEEK),
        declaredOff: objective === 0,
        workingDays: WEEK,
        grid: withPlanned(gridOf(slots), gridOf(recurrences).blocks()),
        send: NOTHING_SENT,
        recurrences: new Map(posed.map((recurrence) => [recurrence.id, recurrence])),
        recurrencesHeld: false,
        ongoing: new Map(posed.map((recurrence) => [recurrence.id, recurrence])),
        settledAhead: new Set(),
    };
}

/** Le bloc que le geste ouvre : celui de ses quarts d'heure, en entier. */
function blockOf(day: DayState, changes: QuarterChanges): EntryTarget {
    const quarters = [...changes.keys()];
    const target = targetAt(day.grid, quarters[0] ?? Quarter.FIRST);
    if (target.kind !== 'edit' || Quarter.between(target.block.start, target.block.end).join() !== quarters.join()) {
        throw new Error('Le geste du cas ne couvre pas un bloc entier.');
    }

    return target;
}

/** Ce qu'on tape dans la fenêtre pour écrire ces quarts d'heure. */
function typed(changes: QuarterChanges): { ticket: string; comment: string } {
    const [cell] = changes.values();
    if (cell?.kind !== 'work') {
        throw new Error('Un ticket était attendu.');
    }

    return { ticket: cell.ticket, comment: cell.comment ?? '' };
}

function written(changes: QuarterChanges): EntryAction {
    return { kind: 'write', changes, gesture: null };
}
