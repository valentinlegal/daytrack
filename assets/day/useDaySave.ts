import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';

import { ALL_SAVED, useSaveShortcut } from '../useSaveShortcut';
import { notice } from './messages';
import type { Favorites } from './useFavorites';
import type { GridEditing } from './useGridEditing';

/** Ce qui enregistre les gestes à son tour : une journée, la liste des favoris. */
interface SavingQueue {
    settled(): Promise<void>;
    refusals(): number;
}

/**
 * Attend que ce qui part déjà soit enregistré : faux si un geste a été refusé entre-temps,
 * qui dit lui-même pourquoi.
 *
 * @param first ce qui s'enregistre d'abord — les fenêtres ouvertes — : refusé, rien
 *              n'attend, et la fenêtre dit pourquoi
 */
export async function allSaved(
    queues: readonly SavingQueue[],
    first: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<boolean> {
    // Compté avant les fenêtres : un geste refusé pendant qu'elles s'enregistrent compte aussi.
    const before = queues.map((queue) => queue.refusals());
    if (!(await first())) {
        return false;
    }
    await Promise.all(queues.map((queue) => queue.settled()));

    return queues.every((queue, index) => queue.refusals() === before[index]);
}

/** Une touche de modification seule — Cmd+Tab qui commence — n'agit pas sur la journée. */
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta']);

/**
 * Quitter la journée pour les réglages — le bouton Réglages, « Mettre à jour le jeton », la
 * flèche du navigateur — : les fenêtres ouvertes s'enregistrent, puis ce qui part encore.
 * Un refus garde la journée, où il se dit : démontée, elle ne le dirait plus. Pendant
 * l'attente, `leaving` est vrai ; un appui ou une touche y renoncent aussitôt, comme avant
 * la fenêtre d'envoi, et ce geste agit sur la journée. Un nouveau départ remplace le premier.
 */
export function useLeaveDay({
    sessions,
    list,
    flush,
    leaveRef,
}: {
    /** Les journées qui écrivent peut-être encore (DaySessions). */
    sessions: { writing(): readonly SavingQueue[] };
    list: SavingQueue;
    /** Enregistre les fenêtres ouvertes (OpenWindows). */
    flush: () => Promise<boolean>;
    /** Ce que l'application appelle avant d'ouvrir les réglages. */
    leaveRef?: RefObject<() => Promise<boolean>> | undefined;
}): { readonly leaving: boolean; readonly leave: () => Promise<boolean> } {
    const [leaving, setLeaving] = useState(false);
    // Ce qui arrête le départ en cours, s'il y en a un.
    const endRef = useRef<((left: boolean) => void) | null>(null);
    const leave = useCallback(() => {
        endRef.current?.(false);
        const listening = new AbortController();
        let answer: (left: boolean) => void = () => undefined;
        const left = new Promise<boolean>((resolve) => {
            answer = resolve;
        });
        // Le départ s'arrête : l'attente est finie, ou un geste y renonce. Seule la première fois compte.
        const end = (saved: boolean) => {
            listening.abort();
            if (endRef.current === end) {
                endRef.current = null;
                setLeaving(false);
            }
            answer(saved);
        };
        const renounce = (event: Event) => {
            if (!(event instanceof KeyboardEvent && MODIFIERS.has(event.key))) {
                end(false);
            }
        };
        endRef.current = end;
        setLeaving(true);
        window.addEventListener('pointerdown', renounce, { capture: true, signal: listening.signal });
        window.addEventListener('keydown', renounce, { capture: true, signal: listening.signal });
        void allSaved([...sessions.writing(), list], flush).then(end);

        return left;
    }, [sessions, list, flush]);
    useLayoutEffect(() => {
        if (leaveRef !== undefined) {
            leaveRef.current = leave;
        }
    }, [leaveRef, leave]);

    return { leaving, leave };
}

/**
 * Ctrl/⌘+S sur la journée, où tout s'enregistre au fil des gestes : le message le dit, une
 * fois enregistré ce qui part encore, du jour affiché comme de celui qu'on vient de quitter.
 * Une fenêtre où l'on saisit s'enregistre comme par Entrée, et rien d'autre ne s'affiche.
 * Il n'envoie jamais rien sur Jira : la fenêtre d'envoi ouverte, ou pendant l'envoi, il ne
 * fait rien. Le message ne vient pas sur un autre jour, ni par-dessus ce qui s'est ouvert
 * pendant l'attente. Pendant qu'une journée se lit, il se tait : un geste fait entre-temps
 * attend qu'elle soit lue, hors de toute file, et rien ne dirait s'il s'enregistre.
 */
export function useDaySave({
    date,
    reading,
    sessions,
    list,
    editing,
    favorites,
    objectiveOpen,
    flush,
    sendOpen,
}: {
    /** Le jour affiché, ou qui s'ouvre. */
    date: string;
    /** La journée se lit encore. */
    reading: boolean;
    /** Les journées qui écrivent peut-être encore (DaySessions). */
    sessions: { writing(): readonly SavingQueue[] };
    list: SavingQueue;
    editing: Pick<GridEditing, 'window' | 'notify'>;
    favorites: Pick<Favorites, 'form' | 'submit'>;
    objectiveOpen: boolean;
    /** Enregistre la fenêtre de ticket et l'objectif du jour ouverts (OpenWindows). */
    flush: () => Promise<boolean>;
    /** La fenêtre d'envoi est ouverte, ou un envoi est en cours. */
    sendOpen: boolean;
}): void {
    const quiet = !sendOpen && favorites.form === null && editing.window === null && !objectiveOpen;
    const shownRef = useRef({ date, quiet });
    useLayoutEffect(() => {
        shownRef.current = { date, quiet };
    });

    useSaveShortcut(() => {
        if (sendOpen) {
            return;
        }
        if (favorites.form !== null) {
            favorites.submit();

            return;
        }
        if (editing.window !== null || objectiveOpen) {
            void flush();

            return;
        }
        if (reading) {
            return;
        }
        void allSaved([...sessions.writing(), list]).then((saved) => {
            if (saved && shownRef.current.date === date && shownRef.current.quiet) {
                editing.notify(notice(ALL_SAVED));
            }
        });
    });
}
