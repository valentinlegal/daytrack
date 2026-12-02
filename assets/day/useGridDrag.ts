import { type Dispatch, type RefObject, type SetStateAction, useEffect, useLayoutEffect, useRef } from 'react';

import type { Grid } from '../grid/grid';
import { extendTo, type Selection, selectQuarter } from '../grid/selection';
import { pointedQuarter } from './columnMeasure';
import { startPointerDrag } from './pointerDrag';

/**
 * Ce qui prend un bloc glissé hors de la grille : la liste des favoris. Le glisser part
 * d'un bloc ; sorti de la colonne des blocs par la gauche, il s'en soulève, et la
 * sélection revient au quart d'heure d'où il est parti.
 */
export interface BlockDropTarget {
    /** Le pointeur passe ici, le ticket du bloc en main : vrai si le bloc s'est soulevé. */
    over(ticket: string, clientX: number, clientY: number): boolean;
    /** Le relâcher ici : vrai si le bloc était soulevé, et le glisser ne fait rien d'autre. */
    drop(ticket: string, clientX: number, clientY: number): boolean;
    /** Échap pendant qu'il est soulevé : il est lâché sans rien poser. */
    cancel(): void;
}

export interface GridDrag {
    /**
     * Un appui sur un quart d'heure commence le glisser.
     *
     * @param start où le pointeur a appuyé, dans la fenêtre du navigateur
     */
    readonly start: (quarter: number, start: { x: number; y: number }) => void;
    /** Le glisser en cours s'arrête là, sans rien poser : le bloc soulevé est lâché. */
    readonly stop: () => void;
}

/**
 * Le glisser pour sélectionner : il suit le pointeur jusqu'au relâcher, même hors de la
 * grille, et fait défiler la grille quand il approche de son bord (pointerDrag.ts). Parti
 * d'un bloc, il peut s'en soulever vers la liste des favoris (BlockDropTarget).
 */
export function useGridDrag({
    grid,
    setSelection,
    laneRef,
    scrollerRef,
    blockDropRef,
}: {
    grid: Grid | null;
    setSelection: Dispatch<SetStateAction<Selection>>;
    /** La colonne des blocs : le pointeur s'y lit en quarts d'heure. */
    laneRef: RefObject<HTMLElement | null>;
    /** La zone qui fait défiler la grille. */
    scrollerRef: RefObject<HTMLElement | null>;
    blockDropRef: RefObject<BlockDropTarget | null> | undefined;
}): GridDrag {
    /**
     * Le glisser en cours : le quart d'heure d'où il part, celui qu'il atteint, le ticket
     * du bloc d'où il part, s'il s'en est soulevé vers les favoris, et de quoi l'arrêter.
     */
    const dragRef = useRef<{
        from: number;
        to: number;
        readonly ticket: string | null;
        lifted: boolean;
        readonly stop: () => void;
    } | null>(null);

    const move = (clientX: number, clientY: number) => {
        const quarter = pointedQuarter(laneRef.current, clientY);
        const drag = dragRef.current;
        if (drag !== null) {
            drag.lifted = drag.ticket !== null && blockDropRef?.current?.over(drag.ticket, clientX, clientY) === true;
        }
        if (drag?.lifted === true) {
            // Soulevé, le bloc ne sélectionne plus ce qu'il a traversé : revenu sur la
            // grille, la sélection repart de son quart d'heure.
            if (drag.to !== drag.from) {
                drag.to = drag.from;
                setSelection(selectQuarter(drag.from));
            }

            return;
        }
        if (quarter === null || drag === null || quarter === drag.to) {
            return;
        }
        drag.to = quarter;
        setSelection(extendTo(selectQuarter(drag.from), quarter));
    };
    // Le relâcher n'ouvre rien : le glisser ne fait que sélectionner, sur des créneaux vides
    // comme sur des blocs, que quelque chose soit copié ou non, comme dans un tableur.
    // Ctrl/⌘+V colle alors sur la plage ; une lettre, Entrée ou « Nouveau ticket… » y
    // ouvrent Nouveau ticket.
    const end = (clientX: number, clientY: number) => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (drag?.ticket != null && blockDropRef?.current?.drop(drag.ticket, clientX, clientY) === true) {
            // Le bloc soulevé est parti dans la liste, ou nulle part : la grille ne garde en
            // sélection que le quart d'heure d'où il est parti.
            setSelection(selectQuarter(drag.from));
        }
    };
    // Échap abandonne le glisser, soulevé ou non, sans rien poser, comme un favori qu'on
    // glisse : la grille ne garde en sélection que son quart d'heure de départ. La fenêtre de
    // ticket restée ouverte n'entend pas cet Échap (pointerDrag.ts), et garde sa saisie.
    const cancel = () => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (drag !== null) {
            setSelection(selectQuarter(drag.from));
        }
        blockDropRef?.current?.cancel();
    };
    const handlersRef = useRef({ move, end, cancel });
    useLayoutEffect(() => {
        handlersRef.current = { move, end, cancel };
    });
    useEffect(
        () => () => {
            dragRef.current?.stop();
        },
        [],
    );

    return {
        start: (quarter, start) => {
            dragRef.current?.stop();
            const stop = startPointerDrag({
                start,
                threshold: 0,
                lane: () => laneRef.current,
                scroller: () => scrollerRef.current,
                onMove: (x, y) => {
                    handlersRef.current.move(x, y);
                },
                onEnd: (x, y) => {
                    handlersRef.current.end(x, y);
                },
                onCancel: () => {
                    handlersRef.current.cancel();
                },
            });
            const content = grid?.at(quarter) ?? null;
            dragRef.current = {
                from: quarter,
                to: quarter,
                ticket: content?.kind === 'work' ? content.ticket : null,
                lifted: false,
                stop,
            };
        },
        stop: () => {
            dragRef.current?.stop();
            if (dragRef.current?.lifted === true) {
                blockDropRef?.current?.cancel();
            }
            dragRef.current = null;
        },
    };
}
