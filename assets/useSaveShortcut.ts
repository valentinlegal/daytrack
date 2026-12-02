import { useEffect, useEffectEvent } from 'react';

import { matchesKeyShortcuts } from './components/keyShortcuts';

/** Ce que dit Ctrl/⌘+S, sur la journée et dans les réglages, quand rien n'a été refusé. */
export const ALL_SAVED = 'Toutes les modifications sont enregistrées.';

/** Ctrl+S, ou ⌘S sur Mac ; jamais une touche morte en cours de composition. */
export function isSaveShortcut(
    event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'>,
): boolean {
    return !event.isComposing && matchesKeyShortcuts(event, 'Control+S');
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
