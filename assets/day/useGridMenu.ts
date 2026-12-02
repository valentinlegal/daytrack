import { type Dispatch, type MouseEvent, type RefObject, type SetStateAction, useRef } from 'react';

import { fromKeyboard, openMenuAt } from '../components/keyboardMenu';
import type { DaySession } from '../grid/daySession';
import * as Quarter from '../grid/quarter';
import { type Selection, selectQuarter } from '../grid/selection';
import { quarterTop } from './columnGeometry';
import { laneX, measureColumn, pointedQuarter } from './columnMeasure';
import type { WindowAim } from './ticketWindowState';
import type { TicketWindows } from './useTicketWindow';

export interface GridMenu {
    /** Le clic droit sur la colonne des blocs, ou le menu ouvert au clavier. */
    readonly onContextMenu: (event: MouseEvent<HTMLElement>) => void;
    /** Le menu du clavier, sur le créneau où la sélection s'arrête, pas là où le navigateur le poserait. */
    readonly openFromKeyboard: () => void;
    /** Où s'ouvre une fenêtre demandée au menu : là où il s'est ouvert, sur le créneau où la sélection s'arrête. */
    readonly aim: () => WindowAim;
    /** Un autre geste est demandé : le menu qui attendait que la fenêtre se ferme ne s'ouvre plus. */
    readonly forget: () => void;
}

/**
 * Le menu du clic droit sur la grille, et celui du clavier (touche Menu, Maj+F10). Il se
 * pose au pointeur, ou sous le créneau où la sélection s'arrête ; ouvert à côté d'une
 * fenêtre de ticket, il attend qu'elle s'enregistre.
 */
export function useGridMenu({
    session,
    closed,
    selection,
    setSelection,
    setPointerCursor,
    windows,
    windowOpen,
    current,
    laneRef,
    listboxRef,
}: {
    session: DaySession | null;
    /** La grille est fermée à la saisie — un jour non travaillé, vide — : le clic droit n'y ouvre rien. */
    closed: boolean;
    selection: Selection;
    setSelection: Dispatch<SetStateAction<Selection>>;
    /** Le curseur vient du pointeur (vrai) ou du clavier (faux). */
    setPointerCursor: (pointer: boolean) => void;
    windows: Pick<TicketWindows, 'held' | 'renounce' | 'flushWindow'>;
    /** Une fenêtre de ticket est ouverte : le menu attend qu'elle s'enregistre. */
    windowOpen: boolean;
    /** La réponse revient-elle à la journée encore affichée ? */
    current: (from: DaySession) => boolean;
    /** La colonne des blocs : le menu s'y pose. */
    laneRef: RefObject<HTMLElement | null>;
    /** La liste des créneaux, d'où part le menu du clavier. */
    listboxRef: RefObject<HTMLElement | null>;
}): GridMenu {
    /**
     * Où le dernier clic droit a ouvert le menu, depuis le bord gauche de la colonne des
     * blocs : « Nouveau ticket… » s'y ouvre. Null quand il s'est ouvert au clavier.
     */
    const menuXRef = useRef<number | null>(null);
    /**
     * Le menu demandé d'un clic droit pendant qu'une fenêtre s'enregistre : il s'ouvre une fois
     * qu'elle s'est fermée, sauf si un autre geste a été demandé entre-temps — un appui ou une
     * touche sur la grille, une fenêtre, un geste qui écrit, un favori déposé. Le dernier
     * demandé l'emporte, comme pour les fenêtres (useTicketWindow), et un menu qui s'ouvre
     * renonce à la fenêtre qui attendait.
     */
    const menuWaitRef = useRef<object | null>(null);
    /** Le menu qu'on rejoue, une fois la fenêtre fermée, avec ce qu'en disait le clic droit. */
    const menuReplayRef = useRef<{
        readonly x: number | null;
        readonly trusted: boolean;
        readonly quarter: number | null;
    } | null>(null);
    /**
     * Le créneau que vise le menu ouvert au clavier : celui où s'arrête la sélection. Il se
     * pose au bas de ce créneau, à la frontière du suivant, et le pointeur qu'il simule ne
     * dit pas lequel des deux il désigne.
     */
    const keyboardMenuRef = useRef<number | null>(null);

    return {
        onContextMenu: (event) => {
            const keyboardQuarter = keyboardMenuRef.current;
            keyboardMenuRef.current = null;
            // Le menu du clavier est déjà ouvert sur le créneau sélectionné (touche Menu,
            // Maj+F10). Le navigateur peut envoyer le sien au relâchement, posé sur la liste
            // entière : il viserait un autre créneau, et on l'ignore.
            if (fromKeyboard(event.nativeEvent)) {
                event.preventDefault();

                return;
            }
            if (closed) {
                event.preventDefault();

                return;
            }
            // Retenue, la fenêtre garde la sélection : un menu viserait autre chose que le
            // créneau sous le pointeur.
            if (windows.held()) {
                event.preventDefault();

                return;
            }
            const replay = menuReplayRef.current;
            menuReplayRef.current = null;
            // Le menu est le dernier geste demandé : la fenêtre qui attendait ne s'ouvre pas.
            windows.renounce();
            const trusted = replay?.trusted ?? event.nativeEvent.isTrusted;
            // Le menu se pose au pointeur, et « Nouveau ticket… » s'ouvre là où il était.
            // Ouvert au clavier, il n'en a pas : la fenêtre prend le milieu de la colonne.
            const x = replay === null ? (trusted ? laneX(laneRef.current, event.clientX) : null) : replay.x;
            const aimed = replay === null ? keyboardQuarter : replay.quarter;
            // Le clic droit à côté enregistre la fenêtre ouverte : le menu attend qu'elle se
            // ferme, où il a été demandé — ouvert aussitôt, il passerait sous elle. Refusée,
            // elle reste ouverte avec son message, la sélection sur ce qu'elle vise, et le
            // menu ne s'ouvre pas.
            if (replay === null && windowOpen) {
                event.preventDefault();
                const { clientX, clientY } = event;
                const from = session;
                const waiting = {};
                menuWaitRef.current = waiting;
                void windows.flushWindow().then((left) => {
                    if (menuWaitRef.current !== waiting) {
                        return;
                    }
                    menuWaitRef.current = null;
                    const lane = laneRef.current;
                    if (left && from !== null && current(from) && lane !== null) {
                        menuReplayRef.current = { x, trusted, quarter: aimed };
                        lane.dispatchEvent(
                            new globalThis.MouseEvent('contextmenu', {
                                bubbles: true,
                                cancelable: true,
                                clientX,
                                clientY,
                            }),
                        );
                    }
                });

                return;
            }
            menuXRef.current = x;
            const quarter = aimed ?? pointedQuarter(laneRef.current, event.clientY);
            // Un clic droit hors de la sélection la remplace, comme dans un tableur. Le menu
            // ouvert au clavier (touche Menu, Maj+F10) arrive ici aussi, sans être de confiance.
            if (quarter !== null && !selection.quarters.includes(quarter)) {
                setSelection(selectQuarter(quarter));
                setPointerCursor(trusted);
            }
        },
        openFromKeyboard: () => {
            keyboardMenuRef.current = selection.head;
            openMenuOn(laneRef.current, listboxRef.current, selection.head);
            keyboardMenuRef.current = null;
        },
        aim: () => ({ x: menuXRef.current, quarter: selection.head }),
        forget: () => {
            menuWaitRef.current = null;
        },
    };
}

/** Ouvre le menu du clic droit sous un quart d'heure, un peu à droite du bord de la colonne. */
function openMenuOn(lane: HTMLElement | null, from: HTMLElement | null, quarter: number | null): void {
    const column = lane === null ? null : measureColumn(lane);
    if (lane === null || column === null || from === null || quarter === null) {
        return;
    }
    openMenuAt(from, lane.getBoundingClientRect().left + column.row * 2, quarterTop(column, quarter + Quarter.MINUTES));
}
