import { useEffect, useRef, useState } from 'react';

import type { ToastMessage } from '../components/Toast';
import type { DaySession, Outcome } from '../grid/daySession';
import { elsewhereRefusal, type GridMessage, refusalMessage, type UndoableGesture, undoMessage } from './messages';
import { shortcutKeys, shortcutLabel } from './shortcuts';

/** Le message en bas de la grille, et ce qui le fait parler. */
export interface GridMessages {
    readonly message: ToastMessage | null;
    /** Une clé neuve, que ni un message ni une fenêtre de ticket n'a prise. */
    readonly next: () => number;
    /**
     * Dit ce message, ou n'en dit plus aucun. Son « Annuler », s'il en a un, défait le dernier
     * geste de la journée.
     *
     * @param key sa clé, quand il se dit pendant un rendu, où l'on n'en tire pas de neuve
     */
    readonly show: (said: GridMessage | null, key?: number) => void;
    /**
     * Un geste part : le message du geste d'avant s'en va, son « Annuler » viserait celui-ci.
     * Rend son tour, que sa réponse présente pour dire ce qu'il a fait.
     */
    readonly begin: () => number;
    /** Aucun autre geste n'est parti depuis celui de ce tour : son message peut proposer « Annuler ». */
    readonly latest: (turn: number) => boolean;
    /**
     * Le message d'un geste : ce qu'il a fait disparaître, ou pourquoi il n'a rien fait. Un
     * autre geste parti depuis, ce qu'il a fait ne se dit plus ; un refus se dit toujours.
     * Sans rien à dire, il laisse le message tel qu'il est : celui du geste d'avant s'en est
     * allé à son départ, et ce qui s'affiche depuis est le refus d'un autre — qu'un geste
     * abandonné derrière lui ne doit pas effacer.
     */
    readonly report: (from: DaySession, outcome: Outcome, gesture: UndoableGesture | null, turn: number) => void;
    /**
     * Le refus d'un geste qui revient après qu'on a changé de jour : la journée affichée — ou
     * celle qui s'ouvre, qui le garde en arrivant — le dit, le jour du geste devant, et rien
     * d'autre n'y change. Revenu pendant que son propre jour se rouvre, il se dit comme sur
     * lui, sans le jour. Ce qu'un tel geste a fait, lui, ne se dit plus.
     */
    readonly elsewhere: (from: DaySession, said: GridMessage | null) => void;
    /**
     * Un message venu d'à côté de la grille — la liste des favoris, l'envoi sur Jira. Son
     * « Annuler », s'il en a un, fait `undo`, et prend Ctrl/⌘+Z tant qu'il est affiché
     * (undoForeign).
     */
    readonly notify: (message: GridMessage | null, undo?: () => void, returnFocus?: () => void) => void;
    readonly dismiss: () => void;
    /**
     * Ctrl/⌘+Z pendant que le message venu d'à côté de la grille est affiché : son « Annuler »
     * le prend, plutôt que la grille. Faux s'il n'y en a pas.
     */
    readonly undoForeign: () => boolean;
}

/**
 * Le message qui dit ce qu'un geste de la grille a fait, ou pourquoi il n'a rien fait, et
 * celui d'un geste fait à côté d'elle. Il ne parle que de la journée affichée : ce qui
 * revient d'une autre ne s'y dit que refusé (elsewhere).
 */
export function useGridMessage({
    mac,
    current,
    openingDay,
    undo,
}: {
    mac: boolean;
    /** La réponse revient-elle à la journée encore affichée ? */
    current: (from: DaySession) => boolean;
    /** Le jour qui s'ouvre, tant qu'il se lit. */
    openingDay: string | null;
    /** Le « Annuler » d'un message de la grille : défaire le dernier geste de la journée. */
    undo: () => void;
}): GridMessages {
    const [message, setMessage] = useState<ToastMessage | null>(null);
    const counterRef = useRef(0);
    /** Le message venu de la liste des favoris, affiché en ce moment : son « Annuler » prend Ctrl/⌘+Z. */
    const foreignKeyRef = useRef<number | null>(null);
    /**
     * Le dernier geste parti qui peut changer la grille. Le message d'un geste ne propose
     * « Annuler » que si aucun autre n'est parti depuis : cet « Annuler » défait le dernier
     * geste de la file, qui serait l'autre.
     */
    const turnRef = useRef(0);
    /** Le jour qui s'ouvre, pour une réponse qui revient après le rendu qui l'a fait partir. */
    const openingDayRef = useRef(openingDay);
    useEffect(() => {
        openingDayRef.current = openingDay;
    }, [openingDay]);

    const next = () => (counterRef.current += 1);

    const show = (gridMessage: GridMessage | null, key?: number) => {
        setMessage(gridMessage === null ? null : toastOf(gridMessage, key ?? next(), mac, undo));
    };

    const elsewhere = (from: DaySession, said: GridMessage | null) => {
        if (said !== null) {
            show(openingDayRef.current === from.date ? said : elsewhereRefusal(from.date, said));
        }
    };

    return {
        message,
        next,
        show,
        begin: () => {
            turnRef.current += 1;
            setMessage(null);

            return turnRef.current;
        },
        latest: (turn) => turn === turnRef.current,
        report: (from, outcome, gesture, turn) => {
            if (!current(from)) {
                elsewhere(from, outcome.kind === 'saved' ? null : refusalMessage(outcome));

                return;
            }
            const said =
                outcome.kind === 'saved'
                    ? gesture === null || turn !== turnRef.current
                        ? null
                        : undoMessage(gesture, outcome.step)
                    : refusalMessage(outcome);
            if (said !== null) {
                show(said);
            }
        },
        elsewhere,
        notify: (shown, foreignUndo, returnFocus) => {
            const key = next();
            foreignKeyRef.current = key;
            setMessage(shown === null ? null : toastOf(shown, key, mac, foreignUndo, returnFocus));
        },
        dismiss: () => {
            setMessage(null);
        },
        undoForeign: () => {
            if (message?.key !== foreignKeyRef.current || message.action === undefined) {
                return false;
            }
            setMessage(null);
            message.action.onAction();

            return true;
        },
    };
}

/**
 * Le message en bas de la grille : le ticket qu'il nomme en gras, puis ce qui s'est passé,
 * et son « Annuler », s'il en a un, qui fait `undo` (Ctrl/⌘+Z, que son infobulle écrit).
 */
function toastOf(
    message: GridMessage,
    key: number,
    mac: boolean,
    undo?: () => void,
    returnFocus?: () => void,
): ToastMessage {
    return {
        key,
        content:
            message.ticket === null ? (
                message.text
            ) : (
                <>
                    <b className="font-mono font-semibold whitespace-nowrap">{message.ticket}</b> {message.text}
                </>
            ),
        action:
            message.undo && undo !== undefined
                ? {
                      label: 'Annuler',
                      title: `Annuler (${shortcutLabel('undo', mac) ?? ''})`,
                      keyShortcuts: shortcutKeys('undo', mac),
                      onAction: undo,
                  }
                : undefined,
        returnFocus,
    };
}
