import {
    type Dispatch,
    type KeyboardEvent,
    type RefObject,
    type SetStateAction,
    useEffect,
    useEffectEvent,
    useRef,
} from 'react';

import { typedTicket } from '../grid/entry';
import type { Grid } from '../grid/grid';
import * as Quarter from '../grid/quarter';
import { moveSelection, type Selection, selectQuarter } from '../grid/selection';
import { GRID_SHORTCUTS, PAGE_SHORTCUTS, shortcutOf } from './shortcuts';
import type { AwaitedGesture, AwaitedGestures } from './useAwaitedGestures';

/** Ce que font les touches de la grille sur la sélection. */
export interface KeyGestures {
    /** Entrée : Nouveau ticket ou Modifier le ticket. */
    readonly enter: () => void;
    /** F2 : Modifier la sélection. */
    readonly edit: () => void;
    readonly clear: () => void;
    readonly menu: () => void;
    readonly copy: () => void;
    readonly cut: () => void;
    readonly paste: () => void;
    /** Une lettre ou un chiffre : Nouveau ticket, ce ticket déjà écrit. */
    readonly type: (ticket: string) => void;
    /** Ctrl/⌘+Z, Ctrl/⌘+Maj+Z, où que soit le curseur hors d'un champ. */
    readonly rewind: (direction: 'undo' | 'redo') => void;
}

export interface GridKeyboard {
    readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
    readonly onFocus: () => void;
    readonly onBlur: () => void;
    /** Rend le curseur à la grille, s'il s'est perdu. */
    readonly focusGrid: () => void;
}

/**
 * Le clavier de la grille : les flèches, Entrée, les raccourcis et les lettres sur la liste
 * des créneaux, annuler et rétablir sur toute la page. Et son curseur : d'où il vient — le
 * clavier ou le pointeur —, et la grille qui défile jusqu'à lui quand il revient au clavier.
 */
export function useGridKeyboard({
    grid,
    openingDay,
    closed,
    selection,
    setSelection,
    setPointerCursor,
    listboxRef,
    scrollerRef,
    visibleTop,
    awaited,
    forgetMenu,
    undoForeign,
    gestures,
}: {
    grid: Grid | null;
    /** Le jour qui s'ouvre, tant qu'il se lit : le curseur s'y déplace, et le reste l'attend. */
    openingDay: string | null;
    /** La grille est fermée à la saisie — un jour non travaillé, vide — : les touches n'y font rien. */
    closed: boolean;
    selection: Selection;
    setSelection: Dispatch<SetStateAction<Selection>>;
    /** Le curseur vient du pointeur (vrai) ou du clavier (faux). */
    setPointerCursor: (pointer: boolean) => void;
    /** La liste des créneaux, qui porte le curseur de la grille. */
    listboxRef: RefObject<HTMLElement | null>;
    /** La zone qui fait défiler la grille. */
    scrollerRef: RefObject<HTMLElement | null>;
    /** L'heure en haut de la vue : le clavier y commence quand rien n'est sélectionné. */
    visibleTop: () => number;
    awaited: AwaitedGestures;
    /** Une touche sur la grille est un autre geste : le menu qui attendait ne s'ouvre plus. */
    forgetMenu: () => void;
    /** Ctrl/⌘+Z : le « Annuler » du message venu d'à côté de la grille le prend ; faux s'il n'y en a pas. */
    undoForeign: () => boolean;
    gestures: KeyGestures;
}): GridKeyboard {
    /**
     * L'écran rend lui-même le curseur à la grille — un clic, une fenêtre ou un menu qui
     * se ferment : ce n'est pas une arrivée au clavier, même après une touche.
     */
    const givingFocusRef = useRef(false);
    /**
     * La page a perdu le focus pendant que la grille l'avait — un autre onglet, une autre
     * application : le navigateur le lui rendra au retour, et personne n'aura tapé Tab.
     * Rendu ailleurs, ou suivi d'une frappe ou d'un appui, ce retour n'est plus à attendre.
     */
    const pageLeftRef = useRef(false);
    /**
     * Le dernier geste venait du clavier. Une fenêtre ou un menu fermés par Échap ou Entrée
     * rendent le curseur à la grille et le montrent, s'il était dans la vue quand la grille a
     * perdu le focus (cursorShownRef) : la grille a pu défiler pendant qu'ils étaient ouverts.
     * Fermés d'un clic, ou sur un curseur déjà hors de vue, la grille ne bouge pas.
     */
    const keyboardLastRef = useRef(false);
    const cursorShownRef = useRef(false);
    useEffect(() => {
        const onKey = () => {
            keyboardLastRef.current = true;
            pageLeftRef.current = false;
        };
        const onPointer = () => {
            keyboardLastRef.current = false;
            pageLeftRef.current = false;
        };
        const onFocusIn = (event: globalThis.FocusEvent) => {
            if (event.target !== listboxRef.current) {
                pageLeftRef.current = false;
            }
        };
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('pointerdown', onPointer, true);
        window.addEventListener('focusin', onFocusIn, true);

        return () => {
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('pointerdown', onPointer, true);
            window.removeEventListener('focusin', onFocusIn, true);
        };
    }, [listboxRef]);

    /** Le créneau du curseur, celui que la liste désigne, tel que l'écran l'affiche déjà. */
    const cursorOption = (): HTMLElement | null => {
        const id = listboxRef.current?.getAttribute('aria-activedescendant');

        return id === null || id === undefined ? null : document.getElementById(id);
    };

    /** Le clavier commence au premier quart d'heure entier en haut de la vue. */
    const keyboardStart = (): Selection => {
        const top = Quarter.ceil(visibleTop());

        return selectQuarter(Math.min(Math.max(top, Quarter.FIRST), Quarter.LAST));
    };

    const reveal = (quarter: number | null) => {
        if (quarter !== null) {
            document.getElementById(optionId(quarter))?.scrollIntoView({ block: 'nearest' });
        }
    };

    // Le clavier, au niveau de la page : annuler et rétablir valent partout, sauf dans
    // un champ, qui garde les siens. L'écouteur est posé une fois et lit l'état courant.
    const onPageKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
        // Une fenêtre qui attend pour s'ouvrir retient aussi annuler et rétablir (keyWhileWaiting).
        if (event.defaultPrevented || editable(event.target) || awaited.awaitedWindow() !== null) {
            return;
        }
        const shortcut = shortcutOf(event, PAGE_SHORTCUTS);
        if (shortcut === null) {
            return;
        }
        event.preventDefault();
        if (shortcut !== 'undo' || !undoForeign()) {
            gestures.rewind(shortcut);
        }
    });
    useEffect(() => {
        const listener = (event: globalThis.KeyboardEvent) => {
            onPageKeyDown(event);
        };
        window.addEventListener('keydown', listener);

        return () => {
            window.removeEventListener('keydown', listener);
        };
    }, []);

    return {
        onKeyDown: (event) => {
            forgetMenu();
            if ((grid === null && openingDay === null) || closed || awaited.keyWhileWaiting(event)) {
                return;
            }
            const key = event.key;
            const command = event.ctrlKey || event.metaKey;
            const shortcut = shortcutOf(event.nativeEvent, GRID_SHORTCUTS);
            if (grid === null && key !== 'ArrowUp' && key !== 'ArrowDown') {
                // La journée s'ouvre encore : le curseur s'y déplace, et le reste l'attend.
                const waiting: AwaitedGesture | null =
                    key === 'Enter' && !command
                        ? event.repeat
                            ? null
                            : { kind: 'enter' }
                        : shortcut === 'delete'
                          ? { kind: 'clear' }
                          : shortcut === 'edit'
                            ? event.repeat
                                ? null
                                : { kind: 'edit' }
                            : shortcut !== null
                              ? { kind: shortcut }
                              : typed(event.nativeEvent)
                                ? { kind: 'type', typed: typedTicket(key) }
                                : null;
                if (waiting !== null || shortcut !== null || key === 'Enter') {
                    event.preventDefault();
                }
                if (waiting !== null) {
                    awaited.awaits(waiting);
                }

                return;
            }
            if (key === 'ArrowUp' || key === 'ArrowDown') {
                event.preventDefault();
                setPointerCursor(false);
                const moved =
                    selection.head === null
                        ? keyboardStart()
                        : moveSelection(selection, key === 'ArrowUp' ? -1 : 1, event.shiftKey);
                setSelection(moved);
                reveal(moved.head);
            } else if (key === 'Enter' && !command) {
                event.preventDefault();
                if (!event.repeat) {
                    gestures.enter();
                }
            } else if (shortcut !== null) {
                event.preventDefault();
                switch (shortcut) {
                    case 'edit':
                        if (!event.repeat) {
                            gestures.edit();
                        }
                        break;
                    case 'delete':
                        gestures.clear();
                        break;
                    case 'menu':
                        gestures.menu();
                        break;
                    case 'copy':
                        gestures.copy();
                        break;
                    case 'cut':
                        gestures.cut();
                        break;
                    case 'paste':
                        gestures.paste();
                        break;
                }
            } else if (typed(event.nativeEvent)) {
                // La touche s'écrit dans la fenêtre, pas une seconde fois dans le champ
                // qui prend le curseur.
                event.preventDefault();
                gestures.type(typedTicket(key));
            }
        },
        onFocus: () => {
            // Le curseur arrive au clavier, par Tab : il compte comme venu du clavier, et sur
            // une grille sans sélection, il s'y montre là où il était resté, sinon en haut de
            // la vue. Resté hors de vue, la grille défile jusqu'à lui, comme aux flèches.
            // Rendu par l'écran, ou par un clic, il garde d'où venait sa sélection, et la
            // grille ne bouge pas. Rendu par le navigateur, au retour sur la page, rien n'a
            // bougé : la grille non plus.
            const restored = pageLeftRef.current;
            pageLeftRef.current = false;
            if (restored || givingFocusRef.current || listboxRef.current?.matches(':focus-visible') !== true) {
                return;
            }
            setPointerCursor(false);
            let shown = selection;
            if (selection.quarters.length === 0) {
                shown = selection.head === null ? keyboardStart() : selectQuarter(selection.head);
                setSelection(shown);
            }
            reveal(shown.head);
        },
        onBlur: () => {
            pageLeftRef.current = !document.hasFocus();
            const option = cursorOption()?.getBoundingClientRect();
            const view = scrollerRef.current?.getBoundingClientRect();
            cursorShownRef.current =
                option !== undefined && view !== undefined && option.bottom > view.top && option.top < view.bottom;
        },
        focusGrid: () => {
            // Fermée à la saisie, la grille ne prend pas le curseur (GridEditing.closed).
            if (closed) {
                return;
            }
            givingFocusRef.current = true;
            listboxRef.current?.focus({ preventScroll: true });
            givingFocusRef.current = false;
            if (keyboardLastRef.current && cursorShownRef.current) {
                cursorOption()?.scrollIntoView({ block: 'nearest' });
            }
        },
    };
}

/** L'identifiant de l'option d'un quart d'heure dans la liste des créneaux. */
export function optionId(quarter: number): string {
    return `creneau-${Quarter.format(quarter).replace(':', '')}`;
}

/**
 * Une lettre ou un chiffre tapé seul : il ouvre Nouveau ticket. Pas un raccourci, ni une
 * touche morte en cours de composition, ni ce qu'Option ou AltGr ajoutent à une lettre.
 */
function typed(event: globalThis.KeyboardEvent): boolean {
    return !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing && /^[\p{L}\p{N}]$/u.test(event.key);
}

/** Un champ où l'on tape, ou une fenêtre : Ctrl/⌘+Z y défait la frappe, pas la grille. */
function editable(target: EventTarget | null): boolean {
    return (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
            target instanceof HTMLInputElement ||
            target instanceof HTMLTextAreaElement ||
            target.closest('[role="dialog"]') !== null)
    );
}
