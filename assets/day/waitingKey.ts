import { typedTicket } from '../grid/entry';
import { GRID_SHORTCUTS, shortcutOf } from './shortcuts';

/**
 * Ce que fait une touche tapée sur la grille pendant qu'une fenêtre demandée attend de
 * s'ouvrir, quelle que soit l'attente : la journée qui s'ouvre encore, ou la fenêtre d'avant
 * qui s'enregistre. Aucune n'agit derrière elle.
 */
type WaitingKey =
    /** Elle s'écrit dans le champ Ticket de la fenêtre, qui contiendra ce ticket. */
    | { readonly kind: 'write'; readonly ticket: string }
    /** Échap : on renonce à la fenêtre. */
    | { readonly kind: 'forget' }
    /** Retenue : ni la grille ni le navigateur n'en font rien. */
    | { readonly kind: 'hold' }
    /** Tab, une touche de fonction, un raccourci du navigateur : il garde son effet, la grille n'en fait rien. */
    | { readonly kind: 'pass' };

const FORGET: WaitingKey = { kind: 'forget' };
const HOLD: WaitingKey = { kind: 'hold' };
const PASS: WaitingKey = { kind: 'pass' };

/**
 * Demandée par une lettre, la fenêtre reçoit les caractères suivants à la suite de son ticket,
 * écrits comme dans le champ, et Retour arrière en efface le dernier. Les autres touches —
 * Entrée, Suppr, les flèches, les raccourcis de la grille — sont retenues. Une touche morte en
 * cours de composition n'écrit rien et ne retient rien.
 *
 * @param typed le ticket tapé jusqu'ici ; null quand la fenêtre n'a pas été demandée par une
 *              lettre, qui ne reçoit alors aucun caractère
 */
export function waitingKey(
    event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'>,
    typed: string | null,
): WaitingKey {
    const { key } = event;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.isComposing) {
        return PASS;
    }
    if (key === 'Escape') {
        return FORGET;
    }
    if (typed !== null && plain && key === 'Backspace') {
        return { kind: 'write', ticket: typed.slice(0, -1) };
    }
    if (typed !== null && plain && key.length === 1) {
        return { kind: 'write', ticket: typedTicket(typed + key) };
    }

    return shortcutOf(event, GRID_SHORTCUTS) !== null || (plain && key !== 'Tab' && !/^F\d+$/.test(key)) ? HOLD : PASS;
}
