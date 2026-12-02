import type { DayState } from '../grid/day';
import type { Outcome } from '../grid/daySession';
import { draftOf, type EntryAction, type EntryDraft, type EntryTarget, quartersOf, replacedBy } from '../grid/entry';
import { type Grid, normalizeTicket, sameCell } from '../grid/grid';
import { type Selection, selectQuarters } from '../grid/selection';
import type { TicketCheck } from '../jira/useTicketLookup';
import { firstRefusal, refusalOf } from '../serverApi';
import { partNote, replaceNote, windowRefusal } from './messages';
import { initialRecurrence, recurrenceChanged, type RecurrenceDraft } from './recurrenceDraft';
import { shapeRefusal } from './ticketSave';
import { aimedQuarter } from './windowPlacement';

/** Une fenêtre Nouveau ticket ou Modifier le ticket, et ce qu'on y a tapé. */
export interface TicketWindow {
    /** Change à chaque ouverture : une nouvelle fenêtre repart de son contenu. */
    readonly key: number;
    readonly target: EntryTarget;
    readonly aim: WindowAim;
    readonly draft: EntryDraft;
    readonly errors: WindowErrors;
    /** Un enregistrement attend sa réponse. */
    readonly sending: boolean;
    /** La case « Récurrence » réglée ; absente, elle est telle qu'à l'ouverture (initialRecurrence). */
    readonly recurrence?: RecurrenceDraft;
    /** La question « quelles fois », qui a pris la place de ses champs ; absente, elle les montre. */
    readonly question?: WindowQuestion;
}

/**
 * Quelles fois change un geste sur un bloc qui revient : « Cette fois seulement », choisi
 * d'avance, ou « Cette fois et les suivantes ». Entrée et un clic à côté valident le choix,
 * comme dans toute fenêtre.
 */
export interface WindowQuestion {
    readonly action: AskAction;
    readonly choice: ScopeChoice;
    /**
     * Posée par la fenêtre du ticket — Enregistrer, la corbeille — : Retour la rend telle qu'on
     * l'a laissée. Posée par la grille — Suppr, Effacer du menu — : Annuler ferme.
     */
    readonly back: boolean;
}

export type ScopeChoice = 'once' | 'following';

type AskAction = Extract<EntryAction, { readonly kind: 'ask' }>;

/** La question qu'une fenêtre qui s'ouvre pose d'emblée, jugée sur la journée enregistrée : Suppr. */
export type Asked = (day: DayState) => { readonly target: EntryTarget; readonly action: AskAction } | null;

/**
 * Là où la fenêtre a été demandée, et donc où elle s'ouvre. Elle le garde tant qu'elle
 * est ouverte, refus compris : elle ne suit pas le pointeur.
 */
export interface WindowAim {
    /**
     * L'horizontale du double-clic ou du clic droit, depuis le bord gauche de la colonne
     * des blocs ; null au clavier, où le milieu de la colonne en tient lieu.
     */
    readonly x: number | null;
    /**
     * Ouverte sur un bloc, le quart d'heure double-cliqué, ou celui où s'arrête la
     * sélection au clavier : elle se pose dessous, et y reste quand Nouveau ticket prend sa
     * place après un refus. Null quand elle s'est ouverte en Nouveau ticket, accrochée à sa
     * sélection.
     */
    readonly quarter: number | null;
}

interface WindowErrors {
    readonly ticket: string | null;
    readonly comment: string | null;
    /** Sous « Jours » et « Jusqu'au » de la récurrence. */
    readonly weekdays: string | null;
    readonly until: string | null;
    /**
     * Sous ses prochaines fois : un créneau qu'une autre récurrence prend déjà. La fenêtre le
     * dit d'elle-même tant qu'elle la connaît ; celui-ci vient d'Enregistrer, ou du serveur.
     */
    readonly rhythm: string | null;
    /** Ce qui ne tient à aucun champ : la journée changée ailleurs, le serveur muet. */
    readonly general: string | null;
    /** Un enregistrement vient d'être refusé : le curseur va au champ refusé. */
    readonly focus: boolean;
}

export const NO_ERRORS: WindowErrors = {
    ticket: null,
    comment: null,
    weekdays: null,
    until: null,
    rhythm: null,
    general: null,
    focus: false,
};

/** Ce que dit la fenêtre quand la journée a changé là où elle écrit. */
export const STALE_REFUSAL = windowRefusal({ kind: 'stale' });

/**
 * Les quarts d'heure auxquels la fenêtre s'accroche : le quart d'heure visé de son bloc,
 * ouverte en Modifier le ticket, même devenue Nouveau ticket après un refus ; sa sélection
 * sinon.
 */
export function anchorQuarters(target: EntryTarget, aim: WindowAim): readonly number[] {
    const quarters = quartersOf(target);
    const aimed = aim.quarter === null ? undefined : aimedQuarter(quarters, aim.quarter);

    return aimed === undefined ? quarters : [aimed];
}

/**
 * La sélection d'une fenêtre ouverte : ses quarts d'heure, arrêtée sur celui que vise
 * Modifier le ticket. Entrée la rouvre donc au même endroit, et les flèches en repartent.
 */
export function windowSelection(target: EntryTarget, aim: WindowAim): Selection {
    const head = aim.quarter === null ? null : (anchorQuarters(target, aim)[0] ?? null);

    return selectQuarters(quartersOf(target), head);
}

/** Un de ces quarts d'heure a changé d'une journée à l'autre. */
export function changedUnder(before: Grid, after: Grid, quarters: readonly number[]): boolean {
    return quarters.some((quarter) => !sameCell(before.at(quarter), after.at(quarter)));
}

export function sameQuarters(a: EntryTarget, b: EntryTarget): boolean {
    return quartersOf(a).join() === quartersOf(b).join();
}

export function errorsOf(outcome: Outcome): WindowErrors {
    if (outcome.kind !== 'invalid') {
        return { ...NO_ERRORS, general: windowRefusal(outcome) };
    }
    const { violations } = outcome;
    const ticket = refusalOf(violations, 'ticket');
    const comment = refusalOf(violations, 'comment');
    const weekdays = refusalOf(violations, 'weekdays');
    const until = refusalOf(violations, 'until');
    const rhythm = refusalOf(violations, 'rhythm');

    return {
        ticket,
        comment,
        weekdays,
        until,
        rhythm,
        general:
            ticket === null && comment === null && weekdays === null && until === null && rhythm === null
                ? firstRefusal(violations)
                : null,
        focus: true,
    };
}

/**
 * Les quarts d'heure qu'écrirait la fenêtre : ceux de ce qu'elle vise, et, sur la question,
 * ceux qu'écrit l'une ou l'autre réponse — la même fois, ses morceaux compris.
 */
export function writtenBy(shown: TicketWindow): readonly number[] {
    const action = shown.question?.action;

    return action === undefined
        ? quartersOf(shown.target)
        : [
              ...new Set([
                  ...quartersOf(shown.target),
                  ...action.once.changes.keys(),
                  ...action.following.changes.keys(),
              ]),
          ];
}

/**
 * Ce que Jira doit avoir dit du ticket tapé avant que la fenêtre parte. La question ne le
 * vérifie que si la réponse choisie écrit un autre ticket que celui du bloc : effacer, ou
 * arrêter sans changer le ticket, partent sans attendre Jira — un bloc qui revient dont Jira ne
 * connaît plus le ticket s'efface donc comme un autre.
 */
export function checkOf(shown: TicketWindow, action: EntryAction, check: TicketCheck): TicketCheck | null {
    if (shown.question === undefined) {
        return check;
    }
    // Allonger écrit le ticket du bloc qui revient : rien de nouveau à vérifier.
    const reshaped = shown.question.action.reshapes?.content;
    const kept =
        reshaped === undefined
            ? normalizeTicket(draftOf(shown.target).ticket)
            : reshaped.kind === 'work'
              ? reshaped.ticket
              : null;
    const written = action.kind === 'write' || action.kind === 'recurrence' ? [...action.changes.values()] : [];

    return written.some((cell) => cell?.kind === 'work' && normalizeTicket(cell.ticket) !== kept) ? check : null;
}

/** La fenêtre avec ses champs, sans la question qui les remplaçait. */
export function withoutQuestion(shown: TicketWindow): TicketWindow {
    if (shown.question === undefined) {
        return shown;
    }
    const fields: { -readonly [K in keyof TicketWindow]?: TicketWindow[K] } = { ...shown };
    delete fields.question;

    return fields as TicketWindow;
}

/** La case « Récurrence » réglée. Régler un champ efface son refus, comme taper dans un champ refusé. */
export function withRecurrenceDraft(open: TicketWindow | null, draft: RecurrenceDraft): TicketWindow | null {
    return open === null || open.sending
        ? open
        : {
              ...open,
              recurrence: draft,
              errors: {
                  ...open.errors,
                  weekdays:
                      draft.weekdays.join() === (open.recurrence?.weekdays ?? []).join() ? open.errors.weekdays : null,
                  // Une date commencée puis vidée change aussi : le champ, vide, n'a
                  // plus rien à compléter.
                  until:
                      draft.until === open.recurrence?.until &&
                      (draft.incomplete === true) === (open.recurrence.incomplete === true)
                          ? open.errors.until
                          : null,
                  // Le créneau se juge de nouveau sur ce qu'on vient de régler.
                  rhythm: draft === open.recurrence ? open.errors.rhythm : null,
                  focus: false,
              },
          };
}

/**
 * Ce qu'on tape dans la fenêtre. Taper dans un champ refusé efface son refus : il se redira
 * au départ du champ, ou au prochain enregistrement.
 */
export function withDraft(open: TicketWindow | null, draft: EntryDraft): TicketWindow | null {
    return open === null || open.sending
        ? open
        : {
              ...open,
              draft,
              errors: {
                  ...open.errors,
                  ticket: draft.ticket === open.draft.ticket ? open.errors.ticket : null,
                  comment: draft.comment === open.draft.comment ? open.errors.comment : null,
                  focus: false,
              },
          };
}

/** On quitte le champ Ticket : une forme refusée se dit là, jamais pendant la frappe. */
export function withTicketShape(open: TicketWindow | null): TicketWindow | null {
    const refusal = open === null || open.sending ? null : shapeRefusal(open.draft.ticket);

    return open === null || refusal === null
        ? open
        : { ...open, errors: { ...open.errors, ticket: refusal, focus: false } };
}

/** Un choix de la question « quelles fois ». */
export function withScope(open: TicketWindow | null, choice: ScopeChoice): TicketWindow | null {
    return open?.question === undefined || open.sending ? open : { ...open, question: { ...open.question, choice } };
}

/**
 * La fenêtre a reçu ce qui n'est pas encore enregistré : ses champs, ou sa case
 * « Récurrence », ne sont plus tels qu'à l'ouverture.
 *
 * @param day la journée enregistrée ; null tant qu'elle n'est pas lue
 */
export function unsaved(shown: TicketWindow, day: DayState | null): boolean {
    const opened = draftOf(shown.target);

    return (
        shown.draft.ticket !== opened.ticket ||
        shown.draft.comment !== opened.comment ||
        (day !== null &&
            recurrenceChanged(
                shown.recurrence ?? null,
                initialRecurrence(shown.target, day),
                day.date,
                day.workingDays,
            ))
    );
}

/**
 * Ce que la fenêtre dit sous ses champs (GridEditing.windowNote) : ce que Nouveau ticket
 * remplacera, ou la partie de bloc que Modifier la sélection modifie.
 */
export function noteOf(shown: TicketWindow | null, grid: Grid | null): string | null {
    const replaced = shown === null || grid === null ? null : replacedBy(grid, shown.target);
    const part = shown?.target.kind === 'part' ? shown.target : null;

    return part !== null
        ? part.beyond
            ? partNote(part.content.ticket, part.quarters.length)
            : null
        : shown === null || replaced === null
          ? null
          : replaceNote(replaced, quartersOf(shown.target).length);
}
