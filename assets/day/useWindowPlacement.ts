import { type RefObject, useMemo, useRef } from 'react';

import { tokenPixels } from '../components/tokenPixels';
import { selectionRuns, selectQuarters } from '../grid/selection';
import { quarterTop } from './columnGeometry';
import { measureColumn } from './columnMeasure';
import { anchorQuarters, type TicketWindow, type WindowAim } from './ticketWindowState';
import {
    across,
    attachWindow,
    type Measured,
    reattachWindow,
    remeasured,
    type Room,
    sameView,
    windowAnchor,
} from './windowPlacement';

/** La fenêtre de ticket, placée. */
export interface PlacedWindow {
    readonly rect: DOMRect;
    /** Son créneau est sorti de la vue : elle s'est arrêtée au bord, et sa flèche disparaît. */
    readonly stopped: boolean;
    /** Sa hauteur au plus, quand elle a grandi au-dessus de son créneau (windowAnchor) ; null sinon. */
    readonly maxHeight: number | null;
}

/**
 * Ce à quoi la fenêtre de ticket ouverte s'accroche — le créneau visé, la sélection ou le
 * bloc —, la grille là où elle est, selon la hauteur de la fenêtre ; null sans fenêtre.
 *
 * Le rectangle se calcule quand Radix le mesure, jamais au rendu : la grille a pu défiler
 * depuis.
 */
export function useWindowPlacement(
    ticketWindow: TicketWindow | null,
    /** La colonne des blocs. */
    laneRef: RefObject<HTMLElement | null>,
    /** La zone qui fait défiler la grille : la fenêtre reste dans ce qu'elle montre. */
    scrollerRef: RefObject<HTMLElement | null>,
): ((height: number) => PlacedWindow) | null {
    /** Comment la fenêtre ouverte s'est accrochée, à quels quarts d'heure, et sur quelle mesure. */
    const attachmentRef = useRef<({ readonly id: string } & Measured) | null>(null);
    const target = ticketWindow?.target ?? null;
    const aim = ticketWindow?.aim ?? null;
    const windowKey = ticketWindow?.key ?? null;
    // La question posée par Suppr est plus étroite que la fenêtre du ticket (TicketWindow.tsx) :
    // elle se centre sur sa propre largeur.
    const narrow = ticketWindow?.question?.back === false;

    return useMemo(() => {
        if (target === null || aim === null || windowKey === null) {
            return null;
        }
        const width = tokenPixels(narrow ? '--w-pop-sm' : '--w-pop');
        const anchored = anchorQuarters(target, aim);
        // Le côté se choisit quand la fenêtre a sa hauteur : ensuite, elle ne fait plus que
        // suivre son créneau, même quand un refus la change de bloc ou de titre, tant qu'elle
        // vise les mêmes quarts d'heure. Qui grandit le fait vers le bas, sans bouger ; seul un
        // écran réduit la replace, quand elle ne tient plus entière nulle part (reattachWindow).
        const id = `${String(windowKey)}:${anchored.join()}`;

        return (height: number) => {
            const lane = laneRef.current;
            if (lane === null) {
                return { rect: new DOMRect(), stopped: false, maxHeight: null };
            }
            const kept = attachmentRef.current?.id === id ? attachmentRef.current : null;
            const placed = placeOn(lane, scrollerRef.current, anchored, aim, { width, height }, kept);
            if (height > 0) {
                attachmentRef.current = { id, ...placed.measured };
            }

            return placed;
        };
    }, [target, aim, windowKey, narrow, laneRef, scrollerRef]);
}

/**
 * Où la fenêtre de ticket s'accroche, dans la partie visible de la grille
 * (windowPlacement.ts) :
 * - Nouveau ticket, au-dessus du créneau visé ou de la sélection, et dessous faute de place ;
 * - Modifier le ticket, sous le quart d'heure visé, et au-dessus faute de place : le haut
 *   du bloc, identifiant et titre, reste visible. Nouveau ticket qui prend sa place après
 *   un refus reste au même endroit.
 *
 * En largeur, les deux se centrent sur le pointeur, leur flèche au pointeur, sans sortir
 * de la colonne des blocs. Elles suivent leur créneau quand la grille défile, et s'arrêtent
 * au bord qu'il a passé.
 *
 * Radix centre la flèche sur le rectangle rendu, et aligne la fenêtre sur son bord gauche
 * (TicketWindow, align « start ») : il part du bord gauche de la fenêtre, et son milieu
 * est l'horizontale que la flèche désigne.
 *
 * @param anchored les quarts d'heure auxquels elle s'accroche (anchorQuarters)
 * @param size     la largeur de la fenêtre, et sa hauteur, contenu compris
 * @param kept     comment elle s'est accrochée, et sur quelle mesure, si elle l'a déjà fait
 */
function placeOn(
    lane: HTMLElement,
    scroller: HTMLElement | null,
    anchored: readonly number[],
    aim: WindowAim,
    { width, height }: { readonly width: number; readonly height: number },
    kept: Measured | null,
): PlacedWindow & { readonly measured: Measured } {
    const rect = lane.getBoundingClientRect();
    const column = measureColumn(lane) ?? { top: rect.top, row: 0 };
    const row = column.row;
    const y = (quarter: number) => quarterTop(column, quarter);
    const frame = scroller?.getBoundingClientRect() ?? rect;
    const view = { top: Math.max(frame.top, 0), bottom: Math.min(frame.bottom, window.innerHeight) };
    const margin = tokenPixels('--s-2');
    const room: Room = { height, gap: tokenPixels('--s-3'), margin };
    const runs = selectionRuns(selectQuarters(anchored)).map(({ start, end }) => ({ top: y(start), bottom: y(end) }));
    const prefer = aim.quarter === null ? 'above' : 'below';
    const attached =
        kept === null
            ? attachWindow(runs, view, room, row, prefer)
            : remeasured(kept, height, view)
              ? reattachWindow(
                    runs,
                    view,
                    room,
                    row,
                    prefer,
                    kept.attachment,
                    !sameView(kept.view, view) ? 'view' : height > kept.height ? 'grown' : 'shrunk',
                )
              : kept.attachment;
    // Sa plus petite hauteur depuis qu'elle s'est accrochée : rapetissée, elle se recolle à son
    // créneau ; ce qu'elle regagne ensuite se prend vers le bas, sans qu'elle bouge
    // (windowAnchor). Ouverte dépliée, la case décochée puis recochée revient sous la souris.
    const opened = kept?.attachment === attached ? Math.min(kept.opened, height) : height;
    const { span, stopped, maxHeight } = windowAnchor(runs, view, room, row, attached, opened);
    // Le bord de la colonne n'en fait pas partie : la fenêtre s'aligne sur les blocs.
    const inside = rect.left + lane.clientLeft;
    const { left, arrow } = across(
        aim.x === null ? null : rect.left + aim.x,
        { left: inside, right: inside + lane.clientWidth },
        width,
        margin,
        // La flèche, large de --s-4, à --s-3 au moins des bords de la fenêtre.
        tokenPixels('--s-3') + tokenPixels('--s-4') / 2,
    );

    return {
        rect: new DOMRect(left, span.top, (arrow - left) * 2, span.bottom - span.top),
        stopped,
        maxHeight,
        measured: { attachment: attached, height, view, opened },
    };
}
