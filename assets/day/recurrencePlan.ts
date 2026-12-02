import type { EntryTarget } from '../grid/entry';
import { fallsOn, type Recurrence, type Schedule, takesOn, timeline, type TimelineDay } from '../grid/recurrence';
import { addDays, isoWeekday } from './calendar';
import {
    draftClash,
    type DraftClash,
    draftSchedule,
    noDayChosen,
    type RecurrenceDraft,
    recurrenceRange,
    type SeenDay,
    untilUnfinished,
} from './recurrenceDraft';

/**
 * Ce que la fenêtre d'un ticket montre et juge de la récurrence qu'on règle, calculé une fois
 * pour elle et sa case : la phrase, les prochaines fois, le créneau pris et l'alternance lisent
 * le même calendrier (draftSchedule), sur la même plage (recurrenceRange). Enregistrer le juge
 * de même (recurrenceAction).
 */
export interface RecurrencePlan {
    /** Sa plage, en minutes, que la phrase dit (recurrenceRange). */
    readonly start: number;
    readonly end: number;
    /**
     * Son calendrier, sans ses fois sur un jour à venir déjà envoyé : aucune récurrence ne le
     * change plus, et aucune n'y prend de créneau.
     */
    readonly schedule: Schedule;
    /** Ses prochaines fois, après le jour du bloc et après aujourd'hui ; aucune sans jour choisi. */
    readonly times: readonly TimelineDay[];
    /** Le créneau qu'une autre récurrence prend déjà (draftClash). */
    readonly clash: DraftClash | null;
    /**
     * Le créneau pris grise Enregistrer, sauf « Jusqu'au » commencé : c'est « Complétez la
     * date. » qu'il dit d'abord.
     */
    readonly taken: boolean;
    /** Sans conflit, l'autre qui revient au même créneau les autres semaines (alternatingWith). */
    readonly alternation: Alternation | null;
}

/** Une autre récurrence qui revient au même créneau les autres semaines, et leurs jours communs. */
interface Alternation {
    readonly recurrence: Recurrence;
    readonly weekdays: readonly number[];
}

/**
 * Ce que la fenêtre montre de la case réglée ainsi, sur le bloc ou la sélection qu'elle vise,
 * et la récurrence de ce bloc s'il revient (linkedRecurrence).
 */
export function recurrencePlan(
    draft: RecurrenceDraft,
    linked: Recurrence | null,
    target: EntryTarget,
    day: SeenDay,
    today: string,
): RecurrencePlan {
    const { start, end } = recurrenceRange(linked, target);
    const ruled = draftSchedule(draft, linked, day, today);
    const schedule: Schedule = {
        ...ruled,
        skipped: [...(ruled.skipped ?? []), ...[...day.settledAhead].filter((settled) => fallsOn(ruled, settled))],
    };
    const clash = draftClash(draft, linked, day, today, start, end);

    return {
        start,
        end,
        schedule,
        // Un jour que les réglages ne travaillent plus ne suffit pas : la case ne le montre pas.
        times: noDayChosen(draft, day.workingDays)
            ? []
            : timeline(schedule, day.date > today ? day.date : today, day.workingDays),
        clash,
        taken: clash !== null && !untilUnfinished(draft),
        alternation: clash === null ? alternatingWith(draft, linked, day, today, start, end) : null,
    };
}

/**
 * Une autre récurrence qui revient au même créneau les autres semaines : la fenêtre le dit,
 * « En alternance avec « Rétrospective », qui revient les autres jeudis. ». Seulement pour une
 * semaine sur n, face à une autre du même n qui partage un de ses jours, sans conflit, et
 * qui revient vraiment en alternance : une de ses fois après aujourd'hui, dans la période de
 * celle qu'on règle, une semaine où celle-ci ne tombe pas.
 */
export function alternatingWith(
    draft: RecurrenceDraft,
    linked: Recurrence | null,
    day: SeenDay,
    today: string,
    start: number,
    end: number,
): Alternation | null {
    const own = draftSchedule(draft, linked, day, today);
    const { rhythm } = own;
    if (!draft.on || rhythm.kind !== 'weekly' || rhythm.everyWeeks === 1) {
        return null;
    }
    for (const other of day.ongoing.values()) {
        const shared = rhythm.weekdays.filter((weekday) => other.rhythm.weekdays.includes(weekday));
        if (
            other.id !== linked?.id &&
            other.rhythm.kind === 'weekly' &&
            other.rhythm.everyWeeks === rhythm.everyWeeks &&
            other.start < end &&
            start < other.end &&
            shared.length > 0 &&
            alternates(own, other, shared, today, day.settledAhead)
        ) {
            return { recurrence: other, weekdays: shared };
        }
    }

    return null;
}

/**
 * L'autre se pose, après aujourd'hui et dans la période de la sienne, un de leurs jours
 * communs d'une semaine où la sienne ne tombe pas — ni sur un jour à venir déjà envoyé, où rien
 * ne se pose plus. Du même « une semaine sur n », leurs semaines se répètent ensemble en n
 * semaines : n + 1 suffisent, comptées après la dernière fois sautée de l'autre.
 */
function alternates(
    own: Schedule,
    other: Recurrence,
    shared: readonly number[],
    today: string,
    closed: ReadonlySet<string>,
): boolean {
    const from = [addDays(today, 1), own.firstDay, other.firstDay].reduce((last, date) => (date > last ? date : last));
    const skipped = [...(other.skipped ?? []), ...closed].filter((date) => date >= from).sort();
    const base = skipped.at(-1) ?? from;
    const limit = addDays(base, 7 * (other.rhythm.everyWeeks + 1));
    for (let date = from; date <= limit && (own.until === null || date <= own.until); date = addDays(date, 1)) {
        if (shared.includes(isoWeekday(date)) && takesOn(other, date) && !closed.has(date) && !fallsOn(own, date)) {
            return true;
        }
    }

    return false;
}
