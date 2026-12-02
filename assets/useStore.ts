import { useCallback, useSyncExternalStore } from 'react';

/** Ce que tient l'écran hors de React — la journée, les tickets, les favoris, les réglages, Jira —, qui prévient quand il change. */
interface Store<T> {
    subscribe(listener: () => void): () => void;
    current(): T;
}

/** Ce qu'il tient, relu à chaque changement ; `empty` tant qu'il n'y en a pas. */
export function useStore<T>(store: Store<T>): T;
export function useStore<T, E>(store: Store<T> | null, empty: E): T | E;
export function useStore<T, E>(store: Store<T> | null, empty?: E): T | E | undefined {
    const subscribe = useCallback((listener: () => void) => store?.subscribe(listener) ?? (() => undefined), [store]);

    return useSyncExternalStore(subscribe, () => (store === null ? empty : store.current()));
}
