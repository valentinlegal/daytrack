import type { Favorite } from '../favorites/favorites';
import { normalizeComment } from '../grid/grid';

/** Le formulaire en tête de liste, ou à la place d'un favori qu'on renomme. */
export interface FavoriteForm {
    /** Change à chaque ouverture : un nouveau formulaire repart de son contenu. */
    readonly key: number;
    /** Le favori renommé ; null pour un ajout. */
    readonly favorite: Favorite | null;
    readonly draft: string;
    /** Le refus, sous le champ. */
    readonly error: string | null;
    /**
     * Change à chaque enregistrement refusé : le curseur revient au champ, où est le
     * message. Zéro sinon.
     */
    readonly refused: number;
    /** Un enregistrement attend sa réponse. */
    readonly sending: boolean;
}

/** Le formulaire tient quelque chose à enregistrer : un ajout commencé, ou un nom changé. */
export function unsavedForm({ favorite, draft }: FavoriteForm): boolean {
    return favorite === null ? draft.trim() !== '' : normalizeComment(draft) !== favorite.name;
}
