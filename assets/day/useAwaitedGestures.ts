import { type KeyboardEvent, useEffect, useEffectEvent, useRef } from 'react';

import type { DaySession } from '../grid/daySession';
import { waitingKey } from './waitingKey';

/** Un geste fait pendant que la journée s'ouvrait, qui attend qu'elle soit lue (awaits). */
export type AwaitedGesture =
    | { readonly kind: 'copy' | 'cut' | 'paste' | 'clear' | 'edit' | 'enter' | 'menu' | 'undo' | 'redo' }
    /** Une lettre : la fenêtre qu'elle demande, et le ticket tapé pour elle (keyWhileWaiting). */
    | { readonly kind: 'type'; typed: string }
    /** Un double-clic : la fenêtre du quart d'heure, et où le pointeur était dans la colonne. */
    | { readonly kind: 'open'; readonly quarter: number; readonly x: number | null }
    | { readonly kind: 'drop'; readonly ticket: string; readonly quarter: number }
    | { readonly kind: 'copyTicket'; readonly ticket: string };

/** Une fenêtre demandée qui attend de s'ouvrir, et le ticket qu'on a tapé pour elle. */
interface AwaitedWindow {
    typed: string | null;
}

export interface AwaitedGestures {
    /** Vrai si la journée s'ouvre encore : le geste l'attend. */
    readonly awaits: (gesture: AwaitedGesture) => boolean;
    /**
     * La fenêtre demandée qui attend de s'ouvrir, et ce qu'on a tapé pour elle : celle qui attend
     * la fenêtre d'avant sur cette journée, ou celle qu'une lettre a demandée à la journée qui
     * s'ouvre. Les touches lui reviennent (keyWhileWaiting) ; null s'il n'y en a pas.
     */
    readonly awaitedWindow: () => AwaitedWindow | null;
    /**
     * Une touche pendant qu'une fenêtre demandée attend de s'ouvrir : elle lui revient, comme si
     * elle était déjà ouverte, et aucune ne fait rien à la grille entre-temps, quelle que soit
     * l'attente (waitingKey). Échap y renonce, la sélection gardée. Faux s'il n'y a pas de telle
     * fenêtre.
     */
    readonly keyWhileWaiting: (event: KeyboardEvent<HTMLElement>) => boolean;
}

/**
 * Ce qu'on a fait sur la journée pendant qu'elle s'ouvrait, dans l'ordre : chaque geste
 * repart une fois qu'elle est lue, sur ce qu'elle montre et la sélection qu'on y a faite en
 * attendant, comme s'il venait d'être fait. Rien ne se perd sans se voir : un autre jour
 * demandé entre-temps y renonce, comme à tout ce qu'on quitte, et une lecture qui échoue le
 * dit à la place de la grille.
 */
export function useAwaitedGestures({
    session,
    openingDay,
    waitingWindow,
    renounce,
    replay,
}: {
    session: DaySession | null;
    /** Le jour qui s'ouvre, tant qu'il se lit ; null une fois lu, ou si sa lecture a échoué. */
    openingDay: string | null;
    /** La fenêtre demandée sur la journée affichée qui attend la fenêtre d'avant ; null sinon. */
    waitingWindow: () => AwaitedWindow | null;
    /** On renonce à la fenêtre qui attendait. */
    renounce: () => void;
    /**
     * Un geste qui a attendu la journée : il se fait sur ce qu'elle montre maintenant, et la
     * sélection qu'on y a faite en attendant.
     */
    replay: (gesture: AwaitedGesture) => void;
}): AwaitedGestures {
    const awaitingRef = useRef<{ readonly date: string; readonly gestures: AwaitedGesture[] } | null>(null);

    const awaitedWindow = (): AwaitedWindow | null => {
        const opening = waitingWindow();
        if (opening !== null) {
            return opening;
        }
        const awaiting = awaitingRef.current;
        const last = session === null && awaiting?.date === openingDay ? awaiting.gestures.at(-1) : undefined;

        return last?.kind === 'type' ? last : null;
    };

    const onArrival = useEffectEvent(replay);
    useEffect(() => {
        const awaiting = awaitingRef.current;
        if (awaiting === null || openingDay === awaiting.date) {
            return;
        }
        awaitingRef.current = null;
        if (session?.date === awaiting.date) {
            awaiting.gestures.forEach((gesture) => {
                onArrival(gesture);
            });
        }
    }, [session, openingDay]);

    return {
        awaits: (gesture) => {
            if (session !== null || openingDay === null) {
                return false;
            }
            const awaiting = awaitingRef.current;
            if (awaiting?.date === openingDay) {
                awaiting.gestures.push(gesture);
            } else {
                awaitingRef.current = { date: openingDay, gestures: [gesture] };
            }

            return true;
        },
        awaitedWindow,
        keyWhileWaiting: (event) => {
            const awaited = awaitedWindow();
            if (awaited === null) {
                return false;
            }
            const outcome = waitingKey(event.nativeEvent, awaited.typed);
            if (outcome.kind !== 'pass') {
                event.preventDefault();
            }
            if (outcome.kind === 'write') {
                awaited.typed = outcome.ticket;
            } else if (outcome.kind === 'forget' && awaited === waitingWindow()) {
                renounce();
            } else if (outcome.kind === 'forget') {
                awaitingRef.current?.gestures.pop();
            }

            return true;
        },
    };
}
