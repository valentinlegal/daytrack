import * as Quarter from '../grid/quarter';

/**
 * Où la grille se place quand on ouvre DayTrack : l'heure en haut de la vue, en minutes
 * depuis minuit.
 *
 * Le jour en cours garde au moins une heure visible après la ligne « maintenant », le
 * haut calé sur une heure pleine : on y note surtout ce qu'on vient de faire, la
 * journée déjà passée reste donc sous les yeux. Un autre jour s'ouvre sur 08:00.
 */
export const OTHER_DAY_TOP = 480;

const AHEAD = 60;
const HOUR = 60;

/**
 * @param now            l'heure qu'il est, si la journée est celle d'aujourd'hui ; null sinon
 * @param visibleMinutes ce que la vue montre de la grille, en minutes
 */
export function openingTop(now: number | null, visibleMinutes: number): number {
    if (now === null) {
        return OTHER_DAY_TOP;
    }
    const top = Math.ceil((now + AHEAD - visibleMinutes) / HOUR) * HOUR;

    return Math.min(Math.max(top, Quarter.FIRST), Quarter.DAY_END);
}

/**
 * Le message d'une journée vide, en minutes, de son premier quart d'heure à la fin du dernier :
 * le premier quart d'heure entier visible en haut de la grille à l'ouverture du jour, après une
 * ligne d'air. Si la ligne « maintenant » passe dans le message, il descend au quart d'heure qui
 * la suit, sauf tout en bas : il tient toujours entre 07:00 et 20:00. La grille le dessine sur
 * cette plage même.
 *
 * Il prend ses deux lignes ; sur un jour fermé, deux de plus pour « Saisir quand même », et une
 * pour « Vos récurrences ne s'y posent pas. » quand une récurrence y serait tombée.
 *
 * @param visibleTop l'heure en haut de la vue à l'ouverture du jour, en minutes
 * @param now        l'heure qu'il est, si la journée est celle d'aujourd'hui ; null sinon
 */
export function emptyHint(
    visibleTop: number,
    now: number | null,
    closed: boolean,
    recurrencesHeld: boolean,
): { readonly start: number; readonly end: number } {
    const hint = (!closed ? 2 : recurrencesHeld ? 5 : 4) * Quarter.MINUTES;
    const last = Quarter.DAY_END - hint;
    const top = Math.min(Math.max(Quarter.ceil(visibleTop) + Quarter.MINUTES, Quarter.FIRST), last);
    const start = now !== null && now > top && now < top + hint ? Math.min(Quarter.ceil(now), last) : top;

    return { start, end: start + hint };
}
