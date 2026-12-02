/**
 * Ce que ce navigateur garde pour l'écran : le thème, le récapitulatif ouvert, la largeur
 * de la colonne. Il peut le refuser — navigation privée, données du site bloquées, qui
 * lèvent dès qu'on touche au stockage — : rien ne se lit alors, et un choix vaut le temps
 * de la page.
 */

/** La valeur gardée, ou null quand il n'y en a pas, ou que le navigateur refuse. */
export function readStored(storage: () => Pick<Storage, 'getItem'>, key: string): string | null {
    try {
        return storage().getItem(key);
    } catch {
        return null;
    }
}

/** Garde la valeur ; null l'oublie. */
export function writeStored(
    storage: () => Pick<Storage, 'setItem' | 'removeItem'>,
    key: string,
    value: string | null,
): void {
    try {
        if (value === null) {
            storage().removeItem(key);
        } else {
            storage().setItem(key, value);
        }
    } catch {
        // Le choix vaut le temps de la page.
    }
}
