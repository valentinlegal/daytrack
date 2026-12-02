import {
    type KeyboardEvent,
    type MouseEvent,
    type RefObject,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';

import type { ToastMessage } from '../components/Toast';
import { selectionActions, type SelectionActions } from '../grid/actions';
import { paste as pasteOn } from '../grid/clipboard';
import type { DayState } from '../grid/day';
import type { Asks, DaySession, Outcome } from '../grid/daySession';
import { dropTicket } from '../grid/drop';
import { type EntryDraft, partTarget, selectionTarget, targetAt, targetOfSelection } from '../grid/entry';
import { PAUSE, work } from '../grid/grid';
import { deselect, EMPTY_SELECTION, extendTo, type Selection, selectQuarter, toggleQuarter } from '../grid/selection';
import type { TicketCheck } from '../jira/useTicketLookup';
import { laneX, pointedQuarter } from './columnMeasure';
import { type GridMessage, PART_REFUSAL, refusalMessage, type UndoableGesture } from './messages';
import {
    gestureExtension,
    type RecurrenceDraft,
    selectionCut,
    selectionErase,
    selectionShorten,
} from './recurrenceDraft';
import { isMac } from './shortcuts';
import { type Asked, sameQuarters, type ScopeChoice, type TicketWindow, type WindowAim } from './ticketWindowState';
import { useAwaitedGestures } from './useAwaitedGestures';
import { type BlockDropTarget, useGridDrag } from './useGridDrag';
import { useGridKeyboard } from './useGridKeyboard';
import { useGridMenu } from './useGridMenu';
import { useGridMessage } from './useGridMessage';
import { type TicketWindows, useTicketWindow } from './useTicketWindow';
import { type PlacedWindow, useWindowPlacement } from './useWindowPlacement';

export interface GridEditing {
    readonly selection: Selection;
    /**
     * Le curseur de la grille vient du pointeur : sans sélection, après Échap, rien ne se
     * dessine. Venu du clavier, la grille s'entoure pour montrer qu'elle le garde.
     */
    readonly pointerCursor: boolean;
    readonly window: TicketWindow | null;
    /**
     * Un jour non travaillé, vide, tant qu'on n'a pas choisi « Saisir quand même » : la
     * grille ne prend aucun geste — ni sélection, ni fenêtre, ni collage, ni favori
     * déposé, ni annulation. Copier un favori reste possible : ce n'est pas écrire. Fermée
     * sous le curseur, elle garde annuler et rétablir pour les gestes qu'on vient d'y faire :
     * le message de l'un d'eux garde son « Annuler ».
     */
    readonly closed: boolean;
    /**
     * Ce que la fenêtre dit sous ses champs : ce que Nouveau ticket remplacera, « Remplace
     * SHOP-482 sur ces 30 minutes. », ou la partie de bloc que Modifier la sélection
     * modifie, « Modifie SHOP-482 sur ces 45 minutes seulement. ».
     */
    readonly windowNote: string | null;
    /** La case « Récurrence » de la fenêtre, telle qu'elle est réglée ; null quand la fenêtre n'en a pas. */
    readonly windowRecurrence: RecurrenceDraft | null;
    readonly setRecurrence: (draft: RecurrenceDraft) => void;
    readonly message: ToastMessage | null;
    /**
     * Ce à quoi la fenêtre de ticket s'accroche — le créneau visé, la sélection ou le
     * bloc —, la grille là où elle est, selon la hauteur de la fenêtre.
     */
    readonly placeWindow: ((height: number) => PlacedWindow) | null;
    /**
     * Ce que Jira sait du ticket tapé dans la fenêtre, qui le tient à jour : un autre geste
     * qui la quitte n'enregistre rien que Jira ait refusé, et attend sa réponse.
     */
    readonly windowCheckRef: RefObject<TicketCheck>;
    readonly mac: boolean;
    readonly dismissMessage: () => void;
    readonly onLaneMouseDown: (event: MouseEvent<HTMLElement>) => void;
    readonly onLaneDoubleClick: (event: MouseEvent<HTMLElement>) => void;
    readonly onLaneContextMenu: (event: MouseEvent<HTMLElement>) => void;
    readonly onListboxKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
    readonly onListboxFocus: () => void;
    readonly onListboxBlur: () => void;
    /** Ce que le menu propose, lu à son ouverture. */
    readonly actions: () => SelectionActions;
    /** « Nouveau ticket… » : la fenêtre s'ouvre sur la sélection exacte. */
    readonly newTicket: () => void;
    /** « Modifier la sélection… » : la fenêtre s'ouvre sur la sélection exacte, déjà remplie. */
    readonly editSelection: () => void;
    readonly copy: () => void;
    /** Couper la sélection ; vrai s'il ouvre la question « Couper une récurrence », qui prend le curseur. */
    readonly cut: () => boolean;
    /** Coller ; vrai s'il ouvre la question « Allonger une récurrence », qui prend le curseur. */
    readonly paste: () => boolean;
    readonly convertToPause: () => void;
    /** Effacer la sélection ; vrai s'il ouvre la question « quelles fois », qui prend le curseur. */
    readonly clear: () => boolean;
    readonly setDraft: (draft: EntryDraft) => void;
    /** On quitte le champ Ticket : une forme refusée se dit là, jamais pendant la frappe. */
    readonly checkTicket: () => void;
    /**
     * Enregistre la fenêtre, comme Entrée. `check` dit ce que Jira sait du ticket tapé : quand
     * il le cherche encore, l'enregistrement attend sa réponse, fenêtre en envoi, et ne part
     * pas si le ticket est introuvable (ticketSave.ts).
     */
    readonly saveWindow: (check: TicketCheck) => void;
    /**
     * La croix, Échap, Annuler. La question posée par la fenêtre du ticket rend ses champs,
     * tels qu'on les a laissés ; sinon, la fenêtre se ferme.
     */
    readonly cancelWindow: () => void;
    /** Un choix de la question « quelles fois ». */
    readonly chooseScope: (choice: ScopeChoice) => void;
    readonly pauseWindow: () => void;
    readonly deleteWindow: () => void;
    /**
     * Enregistre la fenêtre ouverte, comme un clic à côté, avant un geste qui la
     * fermerait : changer de jour. La promesse dit si elle s'est fermée ; refusée, elle
     * reste ouverte avec son message.
     *
     * @param leavingPage la page se ferme : rien n'attend Jira, la réponse n'arriverait
     *                    plus, et le serveur reste juge
     */
    readonly flushWindow: (leavingPage?: boolean) => Promise<boolean>;
    /** La fenêtre de ticket ouverte a reçu ce qui n'est pas encore enregistré. */
    readonly unsavedWindow: () => boolean;
    /** Rend le curseur à la grille, s'il s'est perdu. */
    readonly focusGrid: () => void;
    /**
     * On quitte la grille — Échap, d'où que soit le curseur, un clic dans la colonne des
     * favoris ou dans le récapitulatif : sa sélection s'efface, sans rien écrire, et les
     * flèches repartent du créneau atteint. Faux s'il n'y avait rien à effacer.
     */
    readonly deselect: () => boolean;
    /**
     * Un message venu d'à côté de la grille — la liste des favoris, l'envoi sur Jira —, au
     * même endroit. Son « Annuler », s'il en a un, fait `undo`, et prend Ctrl/⌘+Z tant qu'il
     * est affiché : un geste qui n'est pas de la grille ne doit pas laisser ce raccourci
     * défaire la grille en silence.
     *
     * @param returnFocus où rendre le curseur quand le message part sous lui, si ce n'est pas
     *                    à la grille
     */
    readonly notify: (message: GridMessage | null, undo?: () => void, returnFocus?: () => void) => void;
    /** Un clic sur un favori : son ticket, sans commentaire, dans le presse-papier de l'onglet. */
    readonly copyTicket: (ticket: string) => void;
    /** Un favori déposé sur ce quart d'heure. */
    readonly dropTicket: (ticket: string, quarter: number) => void;
}

/**
 * Les gestes de la grille : la sélection à la souris et au clavier, le glisser, le menu,
 * les raccourcis, la fenêtre de ticket, et le message qui dit ce qu'un geste a fait.
 *
 * Tout passe par la session de la journée affichée : ce qui revient après un changement
 * de jour ne touche plus la grille, et seul un refus s'y dit encore, en message.
 *
 * Chaque morceau se lit seul, dans son fichier : le message (useGridMessage), le glisser
 * (useGridDrag), la fenêtre d'un ticket (useTicketWindow, ticketWindowState) et sa place
 * (useWindowPlacement), le menu (useGridMenu), les gestes qui attendent la journée
 * (useAwaitedGestures), le clavier et le curseur (useGridKeyboard). Ce crochet garde la
 * sélection et la fenêtre ouverte, que les morceaux partagent, et les gestes qui écrivent.
 */
export function useGridEditing({
    session,
    day,
    laneRef,
    scrollerRef,
    listboxRef,
    visibleTop,
    onWindowOpen,
    blockDropRef,
    beforeWindowRef,
    closed = false,
    today,
    openingDay = null,
}: {
    session: DaySession | null;
    day: DayState | null;
    /**
     * Le jour qui s'ouvre, tant qu'il se lit : on y sélectionne déjà, et ce qu'on y fait
     * attend qu'il soit lu (useAwaitedGestures). Null une fois lu, ou si sa lecture a échoué.
     */
    openingDay?: string | null;
    /** La grille est fermée à la saisie : voir GridEditing.closed. */
    closed?: boolean;
    /** « AAAA-MM-JJ » : un bloc qui revient d'un jour passé n'a pas de case « Récurrence ». */
    today: string;
    /** La colonne des blocs : le pointeur s'y lit en quarts d'heure. */
    laneRef: RefObject<HTMLElement | null>;
    /**
     * La zone qui fait défiler la grille : un glisser la fait défiler près de ses bords, et
     * la fenêtre de ticket reste dans ce qu'elle montre.
     */
    scrollerRef: RefObject<HTMLElement | null>;
    /** La liste des créneaux, qui porte le curseur de la grille. */
    listboxRef: RefObject<HTMLElement | null>;
    /** L'heure en haut de la vue : le clavier y commence quand rien n'est sélectionné. */
    visibleTop: () => number;
    /** Une fenêtre de ticket s'ouvre : sous 1280 px, le récapitulatif posé par-dessus la grille se ferme. */
    onWindowOpen: () => void;
    /** Ce qui prend un bloc glissé hors de la grille. */
    blockDropRef?: RefObject<BlockDropTarget | null>;
    /**
     * Ce qui enregistre ce qui est ouvert à côté de la grille — l'objectif, le formulaire
     * d'un favori — avant qu'une fenêtre de ticket s'ouvre ; null quand rien ne l'est.
     * Refusé, cela reste ouvert avec son message, et la fenêtre ne s'ouvre pas : elle se
     * ferait enregistrer quand le curseur reviendrait au champ refusé.
     */
    beforeWindowRef?: RefObject<(() => Promise<boolean>) | null>;
}): GridEditing {
    const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
    const [pointerCursor, setPointerCursor] = useState(false);
    const [ticketWindow, setTicketWindow] = useState<TicketWindow | null>(null);
    const sessionRef = useRef(session);
    useEffect(() => {
        sessionRef.current = session;
    }, [session]);
    /** La réponse revient-elle à la journée encore affichée ? */
    const current = (from: DaySession) => sessionRef.current === from;
    const mac = useMemo(() => isMac(navigator.platform), []);
    /**
     * Annuler ou rétablir, tels que l'écran est au dernier rendu : le message d'un geste
     * survit aux rendus, et son « Annuler » ne doit pas voir la fenêtre qu'il y avait
     * quand il est né.
     */
    const rewindRef = useRef<(direction: 'undo' | 'redo') => void>(() => undefined);
    const messages = useGridMessage({
        mac,
        current,
        openingDay,
        undo: () => {
            rewindRef.current('undo');
        },
    });

    // Un autre jour : sa sélection, sa fenêtre et son message ne le suivent pas. Ce qui s'est
    // fait pendant qu'il s'ouvrait est à lui : la sélection qu'on y a faite, et le refus revenu
    // d'un autre jour qu'on y a dit (useGridMessage, elsewhere), restent quand il arrive.
    const [shownSession, setShownSession] = useState(session);
    const [shownOpening, setShownOpening] = useState(openingDay);
    const sameSession = shownSession === session;
    if (shownSession !== session || shownOpening !== openingDay) {
        const arrived = shownSession === null && session !== null && shownOpening === session.date;
        setShownSession(session);
        setShownOpening(openingDay);
        if (!arrived) {
            setSelection(EMPTY_SELECTION);
            setPointerCursor(false);
            messages.dismiss();
        }
        setTicketWindow(null);
    }
    // La journée affichée a été ouverte à la saisie pendant cette visite : fermée ensuite sous
    // le curseur, elle garde annuler et rétablir (rewind). Une autre visite repart sans.
    const [openedHere, setOpenedHere] = useState<DaySession | null>(null);
    if (session !== null && !closed && openedHere !== session) {
        setOpenedHere(session);
    }

    const grid = day?.grid ?? null;
    const drag = useGridDrag({ grid, setSelection, laneRef, scrollerRef, blockDropRef });
    const windows = useTicketWindow({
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
        stopDrag: drag.stop,
        onWindowOpen,
        beforeWindowRef,
    });
    const placeWindow = useWindowPlacement(ticketWindow, laneRef, scrollerRef);
    const menu = useGridMenu({
        session,
        closed,
        selection,
        setSelection,
        setPointerCursor,
        windows,
        windowOpen: ticketWindow !== null,
        current,
        laneRef,
        listboxRef,
    });
    const awaited = useAwaitedGestures({
        session,
        openingDay,
        waitingWindow: windows.waiting,
        renounce: windows.renounce,
        replay: (gesture) => {
            switch (gesture.kind) {
                case 'copy':
                    copy();
                    break;
                case 'cut':
                    cut();
                    break;
                case 'paste':
                    paste();
                    break;
                case 'clear':
                    clear();
                    break;
                case 'edit':
                    editSelection(keyboardAim());
                    break;
                case 'enter':
                    enter();
                    break;
                case 'menu':
                    menu.openFromKeyboard();
                    break;
                case 'type':
                    typeOnSelection(gesture.typed);
                    break;
                case 'undo':
                case 'redo':
                    rewind(gesture.kind);
                    break;
                case 'open':
                    openOn(gesture.quarter, gesture.x);
                    break;
                case 'drop':
                    dropTicketOn(gesture.ticket, gesture.quarter);
                    break;
                case 'copyTicket':
                    copyTicket(gesture.ticket);
                    break;
            }
        },
    });

    /** Une fenêtre demandée : le menu qui attendait que la fenêtre d'avant se ferme ne s'ouvre plus. */
    const openWindow: TicketWindows['open'] = (aimAt, aim, typed, none) => {
        menu.forget();
        windows.open(aimAt, aim, typed, none);
    };

    /**
     * Un geste qui passe par la file de la journée attend la fenêtre de ticket ouverte : on
     * l'a quittée pour le faire, elle s'enregistre donc d'abord, comme sur un clic à côté, et
     * les gestes s'enregistrent dans l'ordre où on les a faits. Refusée, elle reste ouverte
     * avec son message, et le geste n'a pas lieu.
     *
     * Le geste ne lit pas la fenêtre : il peut partir d'un écran où elle est encore ouverte.
     * Ce qu'il peut faire se juge sur la journée enregistrée, une fois la fenêtre partie : un
     * effacement juste après elle efface ce qu'elle vient d'écrire. De même après un geste
     * encore en route : la journée affichée n'a pas encore ce qu'il écrit, et le geste se juge
     * à son tour dans la file, qui ne fait rien quand il n'y a rien à faire.
     *
     * Fermée, la grille n'en prend aucun, sauf annuler et rétablir quand elle s'est fermée sous le
     * curseur (`evenClosed`, rewind).
     */
    const afterWindow = (
        action: 'copy' | 'cut' | 'pause' | 'clear' | null,
        gesture: (session: DaySession) => void,
        evenClosed = false,
    ) => {
        menu.forget();
        if (session === null || (closed && !evenClosed)) {
            return;
        }
        const from = session;
        const go = () => {
            const { busy, day: saved } = from.current();
            if (
                action === null ||
                busy ||
                selectionActions(saved.grid, from.settledSelection(selection), false)[action]
            ) {
                gesture(from);
            }
        };
        if (ticketWindow === null) {
            go();

            return;
        }
        void windows.flushWindow().then((left) => {
            if (left && current(from)) {
                go();
            }
        });
    };

    /**
     * Un geste sur la grille, qui dit ce qu'il a fait. Le message du geste d'avant s'en va : son
     * « Annuler » viserait celui-ci.
     *
     * @param send ce qu'il écrit, une fois parti
     */
    const run = (from: DaySession, gesture: UndoableGesture, send: () => Promise<Outcome>): Promise<Outcome> => {
        const turn = messages.begin();

        return send().then((outcome) => {
            messages.report(from, outcome, gesture, turn);

            return outcome;
        });
    };

    /**
     * Annuler ou rétablir le dernier geste de la journée. Fermée, la grille n'y répond que si elle
     * était ouverte plus tôt dans cette visite (`openedHere`) : vidée puis mise à 0h00 sous le
     * curseur, elle garde le « Annuler » du message, Ctrl/⌘+Z et Ctrl/⌘+Maj+Z pour les gestes
     * qu'on vient d'y faire. Revenu sur un jour fermé, ou la page rechargée, elle n'y répond
     * plus : « Saisir quand même » la rouvre. Tapé pendant que la journée s'ouvre, le geste
     * l'attend, puis se juge sur elle comme s'il venait d'être tapé.
     */
    const rewind = (direction: 'undo' | 'redo') => {
        if (awaited.awaits({ kind: direction })) {
            return;
        }
        afterWindow(
            null,
            (from) => {
                messages.begin();
                void (direction === 'undo' ? from.undo() : from.redo()).then((outcome) => {
                    const said = refusalMessage(outcome, direction);
                    if (!current(from)) {
                        messages.elsewhere(from, said);
                    } else if (said !== null) {
                        messages.show(said);
                    }
                });
            },
            openedHere === session,
        );
    };
    useLayoutEffect(() => {
        rewindRef.current = rewind;
    });

    /**
     * La sélection telle que les gestes déjà enregistrés l'ont laissée (DaySession.settledSelection) :
     * un geste tapé pendant qu'un collage est en route se juge, à son tour, sur ce qui a été collé.
     */
    const settled = (captured: Selection) => session?.settledSelection(captured) ?? captured;

    const copy = () => {
        afterWindow('copy', (from) => {
            void from.copy(selection);
        });
    };

    /**
     * Couper, coller, effacer, déposer un favori : sur un bloc qui revient, le geste pose la
     * question d'une récurrence — « Effacer une récurrence », « Allonger une récurrence »… — au
     * lieu de se faire. Elle s'ouvre sous le quart d'heure visé, comme une fenêtre, et se juge une
     * dernière fois sur la journée enregistrée, une fois la fenêtre ouverte et les gestes d'avant
     * partis (useTicketWindow, openWhenReady) : si elle n'a plus lieu d'être, le geste se fait.
     *
     * Elle se pose si le bloc revient sur la journée qu'on voit. Sinon, le geste part à son tour,
     * après la fenêtre ouverte (afterWindow) et les gestes encore en route, et se juge sur la
     * journée qu'ils laissent : un bloc qu'ils font revenir — une récurrence que la fenêtre vient de
     * créer, une fois que Ctrl+Z rend — pose la question, sans rien écrire, et les gestes faits
     * après lui sont abandonnés (Asks).
     *
     * Vrai si la question est demandée tout de suite : elle prendra le curseur.
     */
    const askOrDo = (
        action: 'cut' | 'clear' | null,
        asked: Asked,
        aim: WindowAim,
        gesture: (from: DaySession, asks: Asks) => Promise<Outcome>,
    ): boolean => {
        if (session === null || closed) {
            return false;
        }
        const from = session;
        const shown = asked(from.current().day) !== null;
        if (shown) {
            menu.forget();
            windows.demand();
        }
        // Une fenêtre demandée depuis le geste, ou un renoncement, l'emporte sur la question, comme
        // sur une fenêtre qui attend : le geste n'a pas lieu (useTicketWindow, demands).
        const demands = windows.demands();
        const go = () => {
            void gesture(from, (day) => asked(day) !== null).then((outcome) => {
                if (outcome.kind === 'asks' && current(from) && windows.demands() === demands) {
                    ask(null);
                }
            });
        };
        const ask = (left: Promise<boolean> | null) => {
            windows.openWhenReady({ session: from, aimAt: () => null, aim, none: go, asked, typed: null }, left);
        };
        if (shown) {
            ask(ticketWindow === null ? null : windows.flushWindow());

            return true;
        }
        afterWindow(action, go);

        return false;
    };

    /**
     * Couper la sélection. Un seul bloc qui revient, en entier, d'aujourd'hui ou d'un jour à venir :
     * la question « Couper une récurrence », comme Suppr (selectionCut) ; sinon, la coupe ordinaire.
     */
    const cut = (aim: WindowAim = keyboardAim()): boolean => {
        const cutting = selection;

        return askOrDo(
            'cut',
            (day) => selectionCut(day, settled(cutting).quarters, today, aim.quarter),
            aim,
            (from, asks) => run(from, 'cut', () => from.cut(cutting, asks)),
        );
    };

    /**
     * Coller sur la sélection. Le même contenu au bord d'un bloc qui revient l'allonge : la
     * question « Allonger une récurrence » s'ouvre sur ce qu'on colle (gestureExtension) ; sinon,
     * le collage se fait sans rien demander — celui d'une récurrence coupée avec les suivantes
     * compris, qui repart de ce jour (DaySession.paste).
     */
    const paste = (aim: WindowAim = keyboardAim()): boolean => {
        const from = session;
        if (from === null || selection.quarters.length === 0) {
            return false;
        }
        const pasting = selection;

        return askOrDo(
            null,
            (day) => pasteExtension(from, day, settled(pasting)),
            aim,
            (_, asks) =>
                run(from, 'paste', () =>
                    from.paste(pasting, today, asks).then((outcome) => {
                        // Ce qui a été collé devient la sélection, sauf si on en a fait une autre entre-temps.
                        if (current(from)) {
                            setSelection((shown) => from.settledSelection(shown));
                        }

                        return outcome;
                    }),
                ),
        );
    };

    /** Ce que le presse-papier collerait sur cette journée allonge-t-il un bloc qui revient ? */
    const pasteExtension = (from: DaySession, day: DayState, pasting: Selection) => {
        const clipboard = from.clipboard();
        const result = clipboard === null || clipboard.recurrence !== undefined ? null : pasteOn(clipboard, pasting);

        return result?.kind === 'paste' ? gestureExtension(day, result.changes, today, 'paste') : null;
    };

    const convertToPause = () => {
        afterWindow('pause', (from) => {
            void run(from, 'pause', () => from.fillSelection(selection, PAUSE));
        });
    };

    /**
     * Effacer la sélection. Un seul bloc qui revient, en entier, d'aujourd'hui ou d'un jour à
     * venir : la question « Effacer une récurrence » ; son haut ou son bas, qui le raccourcit :
     * « Raccourcir une récurrence » (selectionShorten). Sinon, la sélection s'efface cette fois
     * seulement.
     */
    const clear = (aim: WindowAim = keyboardAim()): boolean => {
        const clearing = selection;

        return askOrDo(
            'clear',
            (day) => {
                const quarters = settled(clearing).quarters;

                return selectionErase(day, quarters, today, aim.quarter) ?? selectionShorten(day, quarters, today);
            },
            aim,
            (from, asks) => run(from, 'clear', () => from.fillSelection(clearing, null, asks)),
        );
    };

    /**
     * « Modifier la sélection… », ou F2 : la fenêtre s'ouvre là où s'ouvrirait Nouveau
     * ticket, remplie du ticket et du commentaire de la sélection. Sur une sélection qui
     * n'en porte pas qu'un, F2 dit pourquoi rien ne s'ouvre ; le choix du menu, lui, est
     * grisé.
     */
    const editSelection = (aim: WindowAim) => {
        if (grid === null || closed || selection.quarters.length === 0) {
            return;
        }
        openWindow(
            (saved) => partTarget(saved, settled(selection)),
            aim,
            null,
            () => {
                messages.show(PART_REFUSAL);
            },
        );
    };

    /** Au clavier, sans pointeur : le milieu de la colonne, et le créneau où s'arrête la sélection. */
    const keyboardAim = (): WindowAim => ({ x: null, quarter: selection.head });

    /**
     * Un ticket tapé sur la sélection : Nouveau ticket s'ouvre dessus, le ticket écrit dans son
     * champ, comme dans une cellule de tableur. Tant que la fenêtre attend, les touches
     * suivantes lui reviennent (useAwaitedGestures, keyWhileWaiting).
     */
    const typeOnSelection = (ticket: string) => {
        openWindow(() => selectionTarget(settled(selection)), keyboardAim(), ticket);
    };

    /**
     * Entrée sur la sélection : Nouveau ticket ou Modifier le ticket. La fenêtre refusée vise
     * déjà cette sélection : Entrée l'enregistre de nouveau, sans en rouvrir une sur ce qu'elle
     * vient d'écrire. Celle qui s'enregistre encore n'est pas refusée : la nouvelle l'attend, et
     * s'ouvre sur ce qu'elle a écrit.
     */
    const enter = () => {
        const target = grid === null ? null : targetOfSelection(grid, selection);
        if (ticketWindow?.sending === false && target !== null && sameQuarters(target, ticketWindow.target)) {
            void windows.flushWindow();
        } else if (target !== null) {
            openWindow((saved) => targetOfSelection(saved, settled(selection)), keyboardAim());
        }
    };

    /** Un double-clic : la fenêtre du quart d'heure, là où était le pointeur dans la colonne. */
    const openOn = (quarter: number, x: number | null) => {
        openWindow((saved) => targetAt(saved, quarter), { x, quarter });
    };

    const copyTicket = (ticket: string) => {
        if (awaited.awaits({ kind: 'copyTicket', ticket }) || session === null) {
            return;
        }
        messages.dismiss();
        // Abandonnée derrière un refus, ou derrière une question, la copie n'a pas eu lieu.
        void session.copyContent(work(ticket)).then((copied) => {
            if (copied !== null && current(session)) {
                messages.show({ ticket, text: 'copié', undo: false });
            }
        });
    };

    /**
     * Un favori déposé. Au bord d'un bloc qui revient du même ticket, sans commentaire, il
     * l'allonge : la question « Allonger une récurrence » s'ouvre sur le quart d'heure déposé.
     */
    const dropTicketOn = (ticket: string, quarter: number) => {
        if (awaited.awaits({ kind: 'drop', ticket, quarter })) {
            return;
        }
        const before = selection;
        const changes = dropTicket(ticket, quarter);
        askOrDo(
            null,
            (day) => gestureExtension(day, changes, today, 'replace'),
            { x: null, quarter },
            (from, asks) => {
                // Le favori posé devient la sélection, sauf si on en a fait une autre entre-temps.
                setSelection((shown) => (shown === before ? selectQuarter(quarter) : shown));

                return run(from, 'replace', () => from.drop(changes, asks));
            },
        );
    };

    const keyboard = useGridKeyboard({
        grid,
        openingDay,
        closed,
        selection,
        setSelection,
        setPointerCursor,
        listboxRef,
        scrollerRef,
        visibleTop,
        awaited,
        forgetMenu: menu.forget,
        undoForeign: messages.undoForeign,
        gestures: {
            enter,
            edit: () => {
                editSelection(keyboardAim());
            },
            clear,
            menu: menu.openFromKeyboard,
            copy,
            cut,
            paste,
            type: typeOnSelection,
            rewind,
        },
    });

    /**
     * Le premier clic de ce qui peut devenir un double-clic est tombé sur la grille. Sinon,
     * le second n'y est pas un geste : le message ou le menu cliqué a disparu sous le
     * pointeur, et ce second clic ne visait pas ce qui est apparu dessous.
     */
    const firstClickOnLaneRef = useRef(false);
    useEffect(() => {
        const listener = (event: globalThis.MouseEvent) => {
            if (event.detail <= 1) {
                firstClickOnLaneRef.current =
                    event.target instanceof Node && laneRef.current?.contains(event.target) === true;
            }
        };
        window.addEventListener('mousedown', listener, true);

        return () => {
            window.removeEventListener('mousedown', listener, true);
        };
    }, [laneRef]);

    return {
        selection,
        pointerCursor,
        window: ticketWindow,
        windowRecurrence: windows.windowRecurrence,
        closed,
        windowNote: windows.windowNote,
        message: messages.message,
        placeWindow,
        windowCheckRef: windows.windowCheckRef,
        mac,
        dismissMessage: messages.dismiss,
        onLaneMouseDown: (event) => {
            if (event.button === 0) {
                menu.forget();
            }
            // Retenue, la fenêtre garde le curseur, quel que soit le bouton : l'appui droit,
            // dont le menu est refusé, le poserait nulle part.
            if (windows.held()) {
                event.preventDefault();

                return;
            }
            const quarter = pointedQuarter(laneRef.current, event.clientY);
            // Pendant que la journée s'ouvre, on y sélectionne déjà : ce qu'on y fera l'attend.
            if (event.button !== 0 || quarter === null || (grid === null && openingDay === null) || closed) {
                return;
            }
            // Ni sélection de texte, ni focus volé par un bloc : le curseur va à la grille.
            event.preventDefault();
            if (event.detail > 1 && !firstClickOnLaneRef.current) {
                return;
            }
            // Un appui est le dernier geste demandé : il renonce à la fenêtre qui attendait, qui
            // viserait autre chose que ce qu'il sélectionne. Le second clic d'un double-clic sur
            // un choix du menu, tombé sur la grille, n'en est pas un.
            windows.renounce();
            keyboard.focusGrid();
            setPointerCursor(true);
            if (event.shiftKey) {
                setSelection((shown) => extendTo(shown, quarter));
            } else if (event.ctrlKey || event.metaKey) {
                setSelection((shown) => toggleQuarter(shown, quarter));
            } else {
                setSelection(selectQuarter(quarter));
                drag.start(quarter, { x: event.clientX, y: event.clientY });
            }
        },
        onLaneDoubleClick: (event) => {
            const quarter = pointedQuarter(laneRef.current, event.clientY);
            if (quarter === null || closed || !firstClickOnLaneRef.current) {
                return;
            }
            const x = laneX(laneRef.current, event.clientX);
            if (!awaited.awaits({ kind: 'open', quarter, x }) && grid !== null) {
                openOn(quarter, x);
            }
        },
        onLaneContextMenu: menu.onContextMenu,
        onListboxFocus: keyboard.onFocus,
        onListboxBlur: keyboard.onBlur,
        onListboxKeyDown: keyboard.onKeyDown,
        actions: () =>
            grid === null || closed ? NO_ACTIONS : selectionActions(grid, selection, session?.hasClipboard() ?? false),
        newTicket: () => {
            openWindow(() => selectionTarget(settled(selection)), menu.aim());
        },
        editSelection: () => {
            editSelection(menu.aim());
        },
        copy,
        cut: () => cut(menu.aim()),
        paste: () => paste(menu.aim()),
        convertToPause,
        clear: () => clear(menu.aim()),
        setRecurrence: windows.setRecurrence,
        setDraft: windows.setDraft,
        checkTicket: windows.checkTicket,
        saveWindow: windows.saveWindow,
        flushWindow: windows.flushWindow,
        unsavedWindow: windows.unsavedWindow,
        cancelWindow: windows.cancelWindow,
        chooseScope: windows.chooseScope,
        pauseWindow: windows.pauseWindow,
        deleteWindow: windows.deleteWindow,
        focusGrid: keyboard.focusGrid,
        deselect: () => {
            // Quitter la grille renonce aussi au menu qui attendait une fenêtre.
            menu.forget();
            if (selection.quarters.length === 0) {
                return false;
            }
            setSelection(deselect(selection));

            return true;
        },
        notify: messages.notify,
        copyTicket,
        dropTicket: dropTicketOn,
    };
}

/** Tant que la journée n'est pas lue, le menu ne propose rien. */
const NO_ACTIONS: SelectionActions = {
    entry: false,
    edit: false,
    copy: false,
    cut: false,
    paste: false,
    pause: false,
    clear: false,
    favorite: null,
};
