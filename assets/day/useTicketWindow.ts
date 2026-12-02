import { type Dispatch, type RefObject, type SetStateAction, useRef, useState } from 'react';

import type { DayState } from '../grid/day';
import type { DaySession } from '../grid/daySession';
import {
    deleteEntry,
    draftOf,
    type EntryAction,
    type EntryTarget,
    pauseEntry,
    quartersOf,
    retarget,
    saveEntry,
} from '../grid/entry';
import type { Grid } from '../grid/grid';
import type { Selection } from '../grid/selection';
import { NO_CHECK, type TicketCheck } from '../jira/useTicketLookup';
import { refusalMessage, undoMessage } from './messages';
import { eraseAction, initialRecurrence, recurrenceAction, seenAgain } from './recurrenceDraft';
import { TicketSave } from './ticketSave';
import {
    type Asked,
    changedUnder,
    checkOf,
    errorsOf,
    noteOf,
    NO_ERRORS,
    STALE_REFUSAL,
    type TicketWindow,
    unsaved,
    type WindowAim,
    type WindowQuestion,
    windowSelection,
    withDraft,
    withoutQuestion,
    withRecurrenceDraft,
    withScope,
    withTicketShape,
    writtenBy,
} from './ticketWindowState';
import type { GridEditing } from './useGridEditing';
import type { GridMessages } from './useGridMessage';

/** Une fenêtre demandée : elle s'ouvre sur la journée enregistrée (openWhenReady). */
export interface WindowRequest {
    readonly session: DaySession;
    /** Ce qu'elle vise sur cette journée ; rien, elle ne s'ouvre pas. */
    readonly aimAt: (grid: Grid) => EntryTarget | null;
    readonly aim: WindowAim;
    /** Ce qui se fait quand elle ne vise rien, s'il y a lieu. */
    readonly none: (() => void) | null;
    readonly asked: Asked | null;
    /** Le ticket tapé sur la grille qui l'a demandée, et ceux d'après (waitingKey) ; null sinon. */
    typed: string | null;
}

/** La fenêtre d'un ticket : ce qui l'ouvre, ce qui l'enregistre, et ce qu'on y fait (GridEditing). */
export interface TicketWindows extends Pick<
    GridEditing,
    | 'windowNote'
    | 'windowRecurrence'
    | 'windowCheckRef'
    | 'setRecurrence'
    | 'setDraft'
    | 'checkTicket'
    | 'saveWindow'
    | 'flushWindow'
    | 'unsavedWindow'
    | 'cancelWindow'
    | 'chooseScope'
    | 'pauseWindow'
    | 'deleteWindow'
> {
    /**
     * Une fenêtre déjà ouverte s'enregistre d'abord, comme sur un clic à côté : une Entrée
     * ou une lettre tapée sur la grille ne la jettent pas. Refusée, elle reste ouverte avec
     * son message, et l'autre ne s'ouvre pas.
     *
     * @param aimAt ce qu'elle vise sur la journée enregistrée ; rien, elle ne s'ouvre pas
     * @param typed le ticket tapé sur la grille, qui l'a demandée
     * @param none  ce qui se dit alors, s'il y a lieu
     */
    readonly open: (
        aimAt: (grid: Grid) => EntryTarget | null,
        aim: WindowAim,
        typed?: string | null,
        none?: (() => void) | null,
    ) => void;
    /**
     * La fenêtre demandée s'ouvre une fois la fenêtre d'avant quittée, ce qui est ouvert à côté
     * de la grille enregistré, et les gestes d'avant enregistrés : ce qu'elle vise se lit sur la
     * journée enregistrée. Ouverte sur un collage encore en route, elle montrerait ce qu'il
     * remplace, et l'enregistrer l'écraserait. Un de ces gestes refusé, elle ne s'ouvre pas,
     * comme ceux qui attendaient derrière lui dans la file : elle partait d'une journée qui
     * n'est plus la bonne, et son refus reste dit.
     *
     * @param left la fenêtre d'avant qui s'enregistre ; null quand il n'y en a plus
     */
    readonly openWhenReady: (request: WindowRequest, left: Promise<boolean> | null) => void;
    /**
     * Un ticket que Jira ne connaît pas garde la fenêtre ouverte, même au clic à côté : ce
     * clic ne déplace rien, et la sélection reste sur ce qu'elle vise. Tout autre refus
     * n'arrive qu'à la réponse du serveur, et la ramène là.
     */
    readonly held: () => boolean;
    /** La fenêtre demandée sur la journée affichée qui attend de s'ouvrir ; null s'il n'y en a pas. */
    readonly waiting: () => WindowRequest | null;
    /** On demande autre chose : une question qu'un geste n'a pas encore posée n'a plus lieu. */
    readonly demand: () => void;
    /** Le compte des demandes, pour savoir si une autre est venue depuis. */
    readonly demands: () => number;
    /** On renonce à la fenêtre qui attendait. */
    readonly renounce: () => void;
}

/**
 * La fenêtre d'un ticket : Nouveau ticket, Modifier le ticket, et la question « quelles
 * fois » sur un bloc qui revient. Elle s'ouvre sur la journée enregistrée, une fois les
 * gestes d'avant partis, s'enregistre comme on la quitte, et suit son bloc quand la
 * journée est relue sous elle.
 */
export function useTicketWindow({
    session,
    day,
    sameSession,
    closed,
    today,
    ticketWindow,
    setTicketWindow,
    setSelection,
    messages,
    current,
    stopDrag,
    onWindowOpen,
    beforeWindowRef,
}: {
    session: DaySession | null;
    day: DayState | null;
    /** La journée affichée est celle du rendu d'avant : relue, ce n'est pas un autre jour. */
    sameSession: boolean;
    /** La grille est fermée à la saisie — un jour non travaillé, vide — : aucune fenêtre ne s'y ouvre. */
    closed: boolean;
    /** « AAAA-MM-JJ » : un bloc qui revient d'un jour passé n'a pas de case « Récurrence ». */
    today: string;
    /**
     * La fenêtre ouverte. Le crochet de la grille la garde : un autre jour la ferme avant
     * qu'elle soit relue ici.
     */
    ticketWindow: TicketWindow | null;
    setTicketWindow: Dispatch<SetStateAction<TicketWindow | null>>;
    setSelection: Dispatch<SetStateAction<Selection>>;
    messages: GridMessages;
    /** La réponse revient-elle à la journée encore affichée ? */
    current: (from: DaySession) => boolean;
    /** Le glisser que le clic à côté avait commencé s'arrête : la fenêtre reste ouverte. */
    stopDrag: () => void;
    /** Une fenêtre de ticket s'ouvre : sous 1280 px, le récapitulatif posé par-dessus la grille se ferme. */
    onWindowOpen: () => void;
    /**
     * Ce qui est ouvert à côté de la grille — l'objectif, le formulaire d'un favori —, qui
     * s'enregistre avant que la fenêtre s'ouvre ; refusé, elle ne s'ouvre pas.
     */
    beforeWindowRef: RefObject<(() => Promise<boolean>) | null> | undefined;
}): TicketWindows {
    /** L'enregistrement de la fenêtre : un seul à la fois, que d'autres gestes attendent. */
    const [save] = useState(() => new TicketSave());
    const windowCheckRef = useRef(NO_CHECK);
    /**
     * La fenêtre qui attend pour s'ouvrir que celle d'avant s'enregistre, et les gestes d'avant
     * avec elle. Seule la dernière demandée s'ouvre, sur la journée telle qu'ils l'ont laissée,
     * et ce qu'on tape sur la grille pendant l'attente s'ajoute à son champ Ticket : une lettre
     * ne demande pas une fenêtre de plus, qui effacerait les autres. Un appui sur la grille y
     * renonce : elle viserait autre chose que ce qu'il sélectionne.
     */
    const openingRef = useRef<WindowRequest | null>(null);
    /**
     * Avance à chaque fenêtre que l'on demande, et à chaque renoncement — un appui sur la grille,
     * le menu, Échap : la question qu'un geste ne découvre qu'une fois la fenêtre ouverte
     * enregistrée n'a pas lieu si on a demandé autre chose depuis (useGridEditing, askOrDo), comme une fenêtre qui
     * attend. Une question qui s'ouvre d'elle-même ne compte pas : personne ne l'a demandée.
     */
    const demandsRef = useRef(0);
    const demand = () => {
        demandsRef.current += 1;
    };

    // La journée relue sous la fenêtre de ticket ouverte — au retour sur la page, ou pendant
    // qu'un autre onglet l'envoie — a pu changer là où elle écrit. Elle suit son bloc tel
    // qu'il est désormais (retarget), garde ce qu'on y a tapé, et dit que la journée a
    // changé : l'enregistrer n'écrase jamais en silence ce qu'un autre onglet a posé. Pendant
    // qu'elle s'enregistre, c'est sa réponse qui en décide.
    //
    // La question « quelles fois », décidée sur la journée d'avant, ne vaut plus : posée par
    // les champs, elle les leur rend, avec ce refus ; posée par Suppr, elle se ferme, et le
    // refus se dit en message, comme quand le serveur la refuse.
    const [shownDay, setShownDay] = useState(day);
    if (shownDay !== day) {
        setShownDay(day);
        const open = ticketWindow;
        if (open !== null && !open.sending && sameSession && shownDay !== null && day !== null) {
            const target = retarget(day.grid, open.target);
            if (target !== open.target || changedUnder(shownDay.grid, day.grid, writtenBy(open))) {
                if (open.question?.back === false) {
                    setTicketWindow(null);
                    // La clé de la fenêtre, tirée du même compteur : aucun message ne l'a prise.
                    messages.show(refusalMessage({ kind: 'stale' }), open.key);
                } else {
                    setTicketWindow({
                        ...withoutQuestion(open),
                        target,
                        errors: { ...open.errors, general: STALE_REFUSAL, focus: false },
                    });
                    setSelection(windowSelection(target, open.aim));
                }
            }
        }
    }

    const openWhenReady = (request: WindowRequest, left: Promise<boolean> | null) => {
        const from = request.session;
        const before = beforeWindowRef?.current ?? null;
        if (left === null && before === null && !from.current().busy) {
            openingRef.current = null;
            presentOn(from.current().day, request);

            return;
        }
        openingRef.current = request;
        const refusals = from.refusals();
        void Promise.all([left ?? true, before?.() ?? true]).then(async ([windowClosed, others]) => {
            const waiting = () =>
                openingRef.current === request &&
                windowClosed &&
                others &&
                current(from) &&
                from.refusals() === refusals;
            while (waiting() && from.current().busy) {
                await from.settled();
            }
            if (!waiting()) {
                if (openingRef.current === request) {
                    openingRef.current = null;
                }

                return;
            }
            openingRef.current = null;
            presentOn(from.current().day, request);
        });
    };

    const presentOn = (saved: DayState, { aimAt, aim, none, asked, typed }: WindowRequest) => {
        const question = asked?.(saved) ?? null;
        const target = question?.target ?? aimAt(saved.grid);
        if (target !== null) {
            present(
                target,
                aim,
                typed,
                question === null ? undefined : { action: question.action, choice: 'once', back: false },
            );
        } else {
            none?.();
        }
    };

    /**
     * L'enregistrement de la fenêtre, sa case « Récurrence » comprise : créer, changer ou
     * arrêter la récurrence du bloc (recurrenceDraft.ts).
     */
    const withRecurrence = (shown: TicketWindow, base: EntryAction): EntryAction => {
        const day = session?.current().day ?? null;
        if (day === null) {
            return base;
        }
        const initial = initialRecurrence(shown.target, day);

        return recurrenceAction(base, shown.target, shown.recurrence ?? initial, initial, day, today);
    };

    /**
     * Un autre geste quitte la fenêtre ouverte : elle s'enregistre, comme sur un clic à
     * côté, et un ticket que Jira ne connaît pas la garde ouverte de la même façon. La
     * promesse dit si elle s'est fermée.
     */
    const leave = (leavingPage = false): Promise<boolean> => {
        if (ticketWindow === null) {
            return Promise.resolve(true);
        }
        const check = windowCheckRef.current;
        const action = windowAction(ticketWindow);
        // La page se ferme : personne ne répondra à la question, c'est le choix d'avance.
        const chosen = leavingPage && action.kind === 'ask' ? action.once : action;

        return write(
            chosen,
            checkOf(ticketWindow, chosen, leavingPage ? { refused: check.refused, known: () => undefined } : check),
        );
    };

    /**
     * Ce que fait l'enregistrement de la fenêtre, comme Entrée ou un clic à côté : la réponse
     * choisie quand elle pose la question, sinon ses champs et sa case « Récurrence ».
     */
    const windowAction = (shown: TicketWindow): EntryAction => {
        const question = shown.question;
        if (question !== undefined) {
            return question.choice === 'once' ? question.action.once : question.action.following;
        }

        return withRecurrence(shown, saveEntry(shown.target, shown.draft));
    };

    /**
     * La fenêtre reste ouverte : la sélection revient à ce qu'elle vise, et le glisser que
     * le clic à côté avait commencé s'arrête.
     */
    const keepWindow = (target: EntryTarget, aim: WindowAim) => {
        stopDrag();
        setSelection(windowSelection(target, aim));
    };

    /**
     * La fenêtre s'ouvre. Le message d'un geste s'en va : la fenêtre pourrait passer
     * dessous, et ce qu'elle va écrire en fera un autre.
     */
    const present = (target: EntryTarget, aimed: WindowAim, typed: string | null, question?: WindowQuestion) => {
        // Nouveau ticket s'accroche à sa sélection, pas à un quart d'heure. Une question posée par
        // la grille s'ouvre sous le quart d'heure visé, même sur ce qu'on colle à côté d'un bloc.
        const aim = target.kind === 'edit' || question !== undefined ? aimed : { ...aimed, quarter: null };
        setSelection(windowSelection(target, aim));
        setTicketWindow({
            key: messages.next(),
            target,
            aim,
            draft: typed === null ? draftOf(target) : { ticket: typed, comment: '' },
            errors: NO_ERRORS,
            sending: false,
            ...(question === undefined ? {} : { question }),
        });
        messages.dismiss();
        onWindowOpen();
    };

    /**
     * Ce que fait la fenêtre ; la promesse dit si elle s'est fermée. Il passe par le chemin
     * commun des champs Ticket (ticketSave.ts) : un enregistrement déjà en route n'en lance
     * pas un second, on attend le sien ; un ticket que Jira ne connaît pas garde la fenêtre
     * ouverte, même au clic à côté, le refus sous son champ.
     *
     * `check`, quand Jira cherche encore le ticket tapé, fait attendre sa réponse : l'attente
     * compte comme l'envoi. Rien ne se tape, rien ne ferme la fenêtre ni n'en ouvre une autre,
     * et ce qui part est ce que la fenêtre montrait au geste. Sans lui — une pause, un
     * effacement —, il n'y a pas de ticket à vérifier.
     */
    const write = (action: EntryAction, check: TicketCheck | null = null): Promise<boolean> => {
        const shown = ticketWindow;
        const from = session;
        if (shown === null) {
            return Promise.resolve(true);
        }
        if (from === null) {
            return Promise.resolve(false);
        }
        let turn = 0;
        // La journée sur laquelle l'enregistrement part : relue changée pendant que Jira
        // cherche le ticket, la fenêtre refusée suit son bloc et le dit.
        const base = from.current().day.grid;

        return save.run({
            check,
            // Un geste fait avant que l'écran ait montré la réponse voit encore l'envoi : c'est
            // cette réponse qui vaut pour lui.
            sending: shown.sending,
            refuse: (ticket, answered) => {
                if (!answered) {
                    setTicketWindow((open) =>
                        open === null
                            ? open
                            : {
                                  ...withoutQuestion(open),
                                  sending: false,
                                  errors: { ...NO_ERRORS, ticket, focus: true },
                              },
                    );

                    return;
                }
                const now = from.current().day.grid;
                const target = retarget(now, shown.target);
                const general =
                    target !== shown.target || changedUnder(base, now, quartersOf(shown.target)) ? STALE_REFUSAL : null;
                keepWindow(target, shown.aim);
                setTicketWindow((open) =>
                    open?.key === shown.key
                        ? {
                              ...withoutQuestion(open),
                              target,
                              sending: false,
                              errors: { ...NO_ERRORS, ticket, general, focus: true },
                          }
                        : open,
                );
            },
            start: () => {
                if (action.kind === 'close') {
                    setTicketWindow(null);

                    return true;
                }
                if (action.kind === 'ask') {
                    // La question prend la place des champs, à la même largeur : ce qu'on y a
                    // tapé reste, que Retour rend.
                    keepWindow(shown.target, shown.aim);
                    setTicketWindow((open) =>
                        open?.key === shown.key
                            ? { ...open, errors: NO_ERRORS, question: { action, choice: 'once', back: true } }
                            : open,
                    );

                    return false;
                }
                if (action.kind === 'refuse') {
                    keepWindow(shown.target, shown.aim);
                    setTicketWindow((open) =>
                        open?.key === shown.key
                            ? {
                                  ...open,
                                  errors: {
                                      ...NO_ERRORS,
                                      weekdays: action.weekdays,
                                      until: action.until,
                                      rhythm: action.rhythm,
                                      focus: true,
                                  },
                              }
                            : open,
                    );

                    return false;
                }
                turn = messages.begin();
                setTicketWindow({ ...shown, sending: true, errors: NO_ERRORS });
                // Décidé sur la journée qu'on voit, il part une fois Jira d'accord : relue changée
                // entre-temps, elle le refuse.
                const seen = from.seen();
                const cuts = action.cuts ?? null;
                if (action.kind === 'recurrence') {
                    const { changes, rule, replaces } = action;

                    return () => from.saveRecurrence(changes, rule, replaces, seen, cuts);
                }
                const { changes } = action;

                return () => from.apply(changes, seen, cuts);
            },
            settle: (outcome) => {
                const closed = outcome.kind === 'saved' || outcome.kind === 'unchanged';
                if (!current(from)) {
                    if (!closed) {
                        messages.elsewhere(from, refusalMessage(outcome));
                    }

                    return closed;
                }
                if (closed) {
                    setTicketWindow((open) => (open?.key === shown.key ? null : open));
                    const gesture = action.kind === 'write' || action.kind === 'recurrence' ? action.gesture : null;
                    // Rien de remplacé, le message en place s'efface (show de null) : report le laisserait.
                    if (outcome.kind === 'saved' && gesture !== null && messages.latest(turn)) {
                        messages.show(undoMessage(gesture, outcome.step));
                    }

                    return true;
                }
                // Posée par la grille, la question n'a pas de champs où dire le refus : elle se
                // ferme, et le refus se dit comme pour un effacement.
                if (shown.question?.back === false) {
                    setTicketWindow((open) => (open?.key === shown.key ? null : open));
                    const said = refusalMessage(outcome);
                    if (said !== null) {
                        messages.show(said);
                    }

                    return false;
                }
                // Un créneau qu'une autre récurrence a pris ailleurs depuis la lecture de la
                // journée : relue, elle la connaît, et la fenêtre montre ses fois prises et
                // l'alternance, sans rien perdre de ce qu'on y a réglé.
                if (outcome.kind === 'invalid' && errorsOf(outcome).rhythm !== null) {
                    void from.refresh();
                }
                // La journée a pu être relue : la fenêtre suit son bloc tel qu'il est désormais.
                // La question posée par ses champs les lui rend, le refus sous le sien.
                const now = from.current().day;
                const target = retarget(now.grid, shown.target);
                keepWindow(target, shown.aim);
                setTicketWindow((open) => {
                    if (open?.key !== shown.key) {
                        return open;
                    }
                    // Refusée parce que la journée, ou la récurrence du bloc, a changé ailleurs :
                    // la fenêtre le dit, et le prochain enregistrement remplace la récurrence
                    // telle qu'elle est désormais.
                    const recurrence =
                        outcome.kind === 'stale' ? seenAgain(open.recurrence, target, now) : open.recurrence;

                    return {
                        ...withoutQuestion(open),
                        target,
                        sending: false,
                        errors: errorsOf(outcome),
                        ...(recurrence === undefined ? {} : { recurrence }),
                    };
                });

                return false;
            },
        });
    };

    return {
        open: (aimAt, aim, typed = null, none = null) => {
            if (session === null || closed) {
                return;
            }
            demand();
            openWhenReady({ session, aimAt, aim, none, asked: null, typed }, ticketWindow === null ? null : leave());
        },
        openWhenReady,
        held: () =>
            ticketWindow !== null && windowCheckRef.current.refused && !ticketWindow.sending && save.current === null,
        waiting: () => {
            const opening = openingRef.current;

            return opening !== null && opening.session === session ? opening : null;
        },
        demand,
        demands: () => demandsRef.current,
        renounce: () => {
            openingRef.current = null;
            demand();
        },
        windowRecurrence:
            ticketWindow === null || session === null
                ? null
                : (ticketWindow.recurrence ?? initialRecurrence(ticketWindow.target, session.current().day)),
        windowNote: noteOf(ticketWindow, day?.grid ?? null),
        windowCheckRef,
        setRecurrence: (draft) => {
            setTicketWindow((open) => withRecurrenceDraft(open, draft));
        },
        setDraft: (draft) => {
            setTicketWindow((open) => withDraft(open, draft));
        },
        checkTicket: () => {
            setTicketWindow(withTicketShape);
        },
        saveWindow: (check) => {
            if (ticketWindow !== null) {
                const action = windowAction(ticketWindow);
                void write(action, checkOf(ticketWindow, action, check));
            }
        },
        flushWindow: leave,
        unsavedWindow: () => ticketWindow !== null && unsaved(ticketWindow, session?.current().day ?? null),
        cancelWindow: () => {
            if (ticketWindow?.sending !== false) {
                return;
            }
            if (ticketWindow.question?.back === true) {
                setTicketWindow(withoutQuestion(ticketWindow));
            } else {
                setTicketWindow(null);
            }
        },
        chooseScope: (choice) => {
            setTicketWindow((open) => withScope(open, choice));
        },
        pauseWindow: () => {
            if (ticketWindow !== null) {
                // « Pause » de Nouveau ticket pose une pause qui revient, la case cochée ;
                // « Convertir en pause » ne change que cette fois.
                const pause = pauseEntry(ticketWindow.target);
                void write(ticketWindow.target.kind === 'new' ? withRecurrence(ticketWindow, pause) : pause);
            }
        },
        deleteWindow: () => {
            const day = session?.current().day ?? null;
            if (ticketWindow !== null && day !== null) {
                // Sur un bloc qui revient, la corbeille demande quelles fois effacer.
                void write(eraseAction(ticketWindow.target, day, today, deleteEntry(ticketWindow.target)));
            }
        },
    };
}
