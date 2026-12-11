import { readStored, writeStored } from './browserStorage';

/**
 * Le thème de l'écran, choisi par navigateur : Clair, Sombre, ou Système.
 *
 * Le choix vit dans localStorage, jamais sur le serveur, pour qu'un poste sombre et
 * un poste clair cohabitent. Le gabarit (templates/base.html.twig) pose le thème
 * avant le premier affichage, avec la même clé : la page ne clignote pas.
 */

export type ThemePreference = 'light' | 'dark' | 'system';
type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'daytrack.theme';

const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * Un choix fait dans cet onglet : l'événement storage ne prévient que les autres. Il
 * porte le choix lui-même, qui vaut pour la page même quand le navigateur refuse de le
 * garder.
 */
const CHOSEN_EVENT = 'daytrack:theme';

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): Theme {
    if (preference === 'system') {
        return systemPrefersDark ? 'dark' : 'light';
    }

    return preference;
}

/**
 * Le choix enregistré, ou « Système » quand il n'y en a pas, qu'il est
 * illisible, ou que le navigateur refuse l'accès au stockage (navigation privée).
 */
export function readPreference(storage: () => Pick<Storage, 'getItem'>): ThemePreference {
    const stored = readStored(storage, THEME_STORAGE_KEY);

    return stored === 'light' || stored === 'dark' ? stored : 'system';
}

/** Le choix enregistré dans ce navigateur. */
export function storedPreference(view: Window): ThemePreference {
    return readPreference(() => view.localStorage);
}

/**
 * Retient le choix dans ce navigateur, et le pose aussitôt sur la page. Refusé par le
 * navigateur (navigation privée), il ne vaut que pour la page.
 */
export function choosePreference(view: Window, preference: ThemePreference): void {
    writeStored(() => view.localStorage, THEME_STORAGE_KEY, preference);
    view.dispatchEvent(new CustomEvent<ThemePreference>(CHOSEN_EVENT, { detail: preference }));
}

/** Prévient d'un choix changé, ici ou dans un autre onglet. Rend de quoi arrêter. */
export function onPreferenceChange(view: Window, listener: (preference: ThemePreference) => void): () => void {
    const onChosen = (event: Event): void => {
        if (event instanceof CustomEvent && isPreference(event.detail)) {
            listener(event.detail);
        }
    };
    const onStorage = (event: StorageEvent): void => {
        if (event.key === THEME_STORAGE_KEY || event.key === null) {
            listener(storedPreference(view));
        }
    };
    view.addEventListener(CHOSEN_EVENT, onChosen);
    view.addEventListener('storage', onStorage);

    return () => {
        view.removeEventListener(CHOSEN_EVENT, onChosen);
        view.removeEventListener('storage', onStorage);
    };
}

/**
 * Pose le thème sur la racine, puis le suit : un système qui passe au sombre en
 * cours de journée, un choix changé ici ou dans un autre onglet. Rend de quoi arrêter.
 */
export function followTheme(root: HTMLElement, view: Window): () => void {
    const query = view.matchMedia(SYSTEM_DARK_QUERY);
    let preference = storedPreference(view);
    const apply = (): void => {
        root.dataset.theme = resolveTheme(preference, query.matches);
    };
    const onSystemChange = (): void => {
        apply();
        reloadIcon(root.ownerDocument, query.matches);
    };

    apply();
    query.addEventListener('change', onSystemChange);
    const stop = onPreferenceChange(view, (chosen) => {
        preference = chosen;
        apply();
    });

    return () => {
        query.removeEventListener('change', onSystemChange);
        stop();
    };
}

/**
 * L'icône de l'onglet suit le système, comme la barre du navigateur qui la porte, et pas le
 * thème choisi. Elle le lit à son chargement seulement : changer son adresse la recharge.
 * Celle de l'année ou celle de Noël (christmas.ts) reste la même.
 */
function reloadIcon(page: Document, dark: boolean): void {
    const icon = page.querySelector('link[rel="icon"][type="image/svg+xml"]');
    const path = icon?.getAttribute('href')?.split('?')[0];
    if (icon !== null && path !== undefined) {
        icon.setAttribute('href', `${path}?theme=${dark ? 'dark' : 'light'}`);
    }
}

function isPreference(value: unknown): value is ThemePreference {
    return value === 'light' || value === 'dark' || value === 'system';
}
