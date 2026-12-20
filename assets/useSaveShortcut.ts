import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useEffectEvent } from 'react';

import { matchesKeyShortcuts } from './components/keyShortcuts';

/** Ce que dit Ctrl/⌘+S, sur la journée et dans les réglages, quand rien n'a été refusé. */
export const ALL_SAVED = 'Toutes les modifications sont enregistrées.';

/** Ctrl+S, ou ⌘S sur Mac ; jamais une touche morte en cours de composition. */
function isSaveShortcut(
    event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'>,
): boolean {
    return !event.isComposing && matchesKeyShortcuts(event, 'Control+S');
}

/**
 * Entrée enregistre, une fois : une touche tenue ne renvoie pas l'enregistrement à chaque
 * répétition. Dans une fenêtre où l'on saisit, Ctrl/⌘+S fait de même.
 *
 * @param shortcut faux hors d'une fenêtre : le champ laisse Ctrl/⌘+S à la page, dont
 *                 useSaveShortcut enregistre aussi ce qui est tapé
 */
export function saveOnEnter(save: () => void, { shortcut = true }: { readonly shortcut?: boolean } = {}) {
    return (event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        if (event.key === 'Enter' || (shortcut && isSaveShortcut(event.nativeEvent))) {
            event.preventDefault();
            if (!event.repeat) {
                save();
            }
        }
    };
}

/**
 * Ctrl/⌘+S n'ouvre jamais la boîte « Enregistrer la page » du navigateur, qui ne servirait
 * à rien ici : l'écran affiché fait `save`, s'il en a un. Un champ qui l'a déjà pris pour
 * Entrée (saveOnEnter) a fait le geste, et une touche tenue ne le refait pas. L'écouteur est
 * posé une fois et lit l'état courant.
 */
export function useSaveShortcut(save?: () => void): void {
    const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
        if (!isSaveShortcut(event)) {
            return;
        }
        const taken = event.defaultPrevented;
        event.preventDefault();
        if (!taken && !event.repeat) {
            save?.();
        }
    });
    useEffect(() => {
        const listener = (event: KeyboardEvent) => {
            onKeyDown(event);
        };
        window.addEventListener('keydown', listener);

        return () => {
            window.removeEventListener('keydown', listener);
        };
    }, []);
}
