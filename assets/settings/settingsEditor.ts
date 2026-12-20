import { firstRefusal, UNSAVED } from '../serverApi';
import type { Settings, SettingsApi, SettingsResult } from './settingsApi';
import type { Tint } from './tints';

/** Ce que dit la page quand les réglages ne se lisent pas. */
export const UNREAD = "DayTrack n'a pas pu afficher les réglages. Rechargez la page.";

/** Ce qu'un refus vise : l'endroit de la page où il se dit, l'objectif d'un jour par son jour ISO. */
export type SettingsArea = `objective:${string}` | 'days' | 'types';

/** Ce qui vise l'objectif de ce jour de la semaine ISO. */
export function objectiveArea(day: number): SettingsArea {
    return `objective:${String(day)}`;
}

/** Un objectif ne s'est pas enregistré, ou s'est fait refuser. */
export function objectiveUnsaved(snapshot: EditorSnapshot): boolean {
    return Object.keys(snapshot.errors).some((area) => area.startsWith('objective:'));
}

export interface EditorSnapshot {
    /** Les réglages tels que la page les montre : ceux du serveur, et ce qui part ; null tant qu'ils ne sont pas lus. */
    readonly settings: Settings | null;
    /** Ils ne se lisent pas. */
    readonly unread: boolean;
    readonly errors: Readonly<Partial<Record<SettingsArea, string>>>;
}

type Change =
    | { readonly kind: 'objective'; readonly day: number; readonly minutes: number }
    | { readonly kind: 'day'; readonly day: number; readonly worked: boolean }
    | { readonly kind: 'tint'; readonly type: string; readonly color: Tint };

/**
 * Les réglages que la page change, sans bouton : chacun s'applique aussitôt à l'écran et
 * part au serveur.
 *
 * Une seule écriture à la fois, dans l'ordre des gestes : chaque réponse rend des
 * réglages plus récents que la précédente, et une réponse en retard ne défait jamais
 * l'écran. Un réglage changé plusieurs fois pendant qu'une écriture attend ne part
 * qu'une fois, à sa dernière valeur. Un refus remet ce qu'il visait comme le serveur le
 * tient, et se dit à son endroit.
 */
export class SettingsEditor {
    private readonly api: SettingsApi;
    private readonly listeners = new Set<() => void>();
    private server: Settings | null = null;
    private unread = false;
    private errors: Partial<Record<SettingsArea, string>> = {};
    /** Ce qui attend de partir, par réglage, dans l'ordre où on l'a changé. */
    private readonly pending = new Map<string, Change>();
    private sending: Change | null = null;
    /** Les réponses reçues aux écritures : une lecture partie avant l'une d'elles est dépassée. */
    private answered = 0;
    /** Les lectures parties, et la dernière appliquée : une plus ancienne ne revient pas sur elle. */
    private reads = 0;
    private applied = 0;
    private waiting: (() => void)[] = [];
    private snapshot: EditorSnapshot = { settings: null, unread: false, errors: {} };

    constructor(api: SettingsApi) {
        this.api = api;
    }

    current(): EditorSnapshot {
        return this.snapshot;
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);

        return () => {
            this.listeners.delete(listener);
        };
    }

    /**
     * Lit les réglages, à l'ouverture et à chaque retour sur la page : un autre onglet, ou un
     * client MCP, a pu les changer. Une écriture revenue pendant la lecture, ou une lecture
     * partie après elle et déjà revenue, rend des réglages plus récents : elle ne les défait pas. Une écriture
     * encore en route passe par-dessus, puis sa réponse la remplace.
     */
    async load(): Promise<void> {
        const answered = this.answered;
        this.reads += 1;
        const read = this.reads;
        try {
            const settings = await this.api.read();
            if (answered !== this.answered || read < this.applied) {
                return;
            }
            this.applied = read;
            this.server = settings;
            this.unread = false;
        } catch {
            this.unread = this.server === null;
        }
        this.publish();
    }

    setHabitualObjective(day: number, minutes: number): void {
        this.change({ kind: 'objective', day, minutes });
    }

    setWorkingDay(day: number, worked: boolean): void {
        this.change({ kind: 'day', day, worked });
    }

    recolor(type: string, color: Tint): void {
        this.change({ kind: 'tint', type, color });
    }

    /** Rien n'attend de partir ni de réponse. */
    idle(): boolean {
        return this.sending === null && this.pending.size === 0;
    }

    /** Attend que tout ce qui a été changé soit enregistré, ou refusé : avant de quitter la page. */
    settled(): Promise<void> {
        if (this.idle()) {
            return Promise.resolve();
        }

        return new Promise((resolve) => {
            this.waiting.push(resolve);
        });
    }

    /**
     * Attend que tout soit enregistré : vrai si rien ne se dit refusé, ni pas abouti, sous un
     * contrôle de la page.
     */
    async saved(): Promise<boolean> {
        await this.settled();

        return Object.keys(this.errors).length === 0;
    }

    private change(change: Change): void {
        const key = keyOf(change);
        // Le réglage passe en dernier : c'est sa valeur la plus récente.
        this.pending.delete(key);
        this.pending.set(key, change);
        this.errors = withoutError(this.errors, areaOf(change));
        if (change.kind === 'day' && !change.worked) {
            // Le jour décoché n'a plus de champ : le refus de son objectif part avec lui.
            this.errors = withoutError(this.errors, objectiveArea(change.day));
        }
        this.publish();
        void this.drain();
    }

    private async drain(): Promise<void> {
        if (this.sending !== null) {
            return;
        }
        for (let next = this.pending.entries().next(); !next.done; next = this.pending.entries().next()) {
            const [key, change] = next.value;
            this.pending.delete(key);
            this.sending = change;
            try {
                const result = await this.send(change);
                if (result.status === 'saved') {
                    this.server = result.settings;
                } else {
                    this.refuse(change, firstRefusal(result.violations));
                }
            } catch {
                this.refuse(change, UNSAVED);
            }
            this.sending = null;
            this.answered += 1;
            this.publish();
        }
        const waiting = this.waiting;
        this.waiting = [];
        for (const resolve of waiting) {
            resolve();
        }
    }

    /**
     * Dit le refus à son endroit. L'objectif d'un jour décoché entre-temps n'a plus de champ
     * où le dire : son refus part avec lui, comme au décochage.
     */
    private refuse(change: Change, message: string): void {
        if (change.kind === 'objective' && this.shown()?.workingDays.includes(change.day) !== true) {
            return;
        }
        this.errors = { ...this.errors, [areaOf(change)]: message };
    }

    /** Les réglages tels que la page les montre : ceux du serveur, et ce qui part. */
    private shown(): Settings | null {
        let settings = this.server;
        if (settings !== null) {
            for (const change of [...(this.sending === null ? [] : [this.sending]), ...this.pending.values()]) {
                settings = applied(settings, change);
            }
        }

        return settings;
    }

    private send(change: Change): Promise<SettingsResult> {
        switch (change.kind) {
            case 'objective':
                return this.api.setHabitualObjective(change.day, change.minutes);
            case 'day':
                return this.api.setWorkingDay(change.day, change.worked);
            case 'tint':
                return this.api.recolor(change.type, change.color);
        }
    }

    private publish(): void {
        this.snapshot = { settings: this.shown(), unread: this.unread, errors: this.errors };
        for (const listener of this.listeners) {
            listener();
        }
    }
}

function keyOf(change: Change): string {
    switch (change.kind) {
        case 'objective':
            return objectiveArea(change.day);
        case 'day':
            return `day:${String(change.day)}`;
        case 'tint':
            return `tint:${change.type}`;
    }
}

function areaOf(change: Change): SettingsArea {
    return change.kind === 'objective' ? objectiveArea(change.day) : change.kind === 'day' ? 'days' : 'types';
}

function withoutError(
    errors: Partial<Record<SettingsArea, string>>,
    area: SettingsArea,
): Partial<Record<SettingsArea, string>> {
    if (errors[area] === undefined) {
        return errors;
    }

    return Object.fromEntries(Object.entries(errors).filter(([other]) => other !== area));
}

/** Les réglages avec ce changement, comme le serveur les rendra s'il l'accepte. */
function applied(settings: Settings, change: Change): Settings {
    switch (change.kind) {
        case 'objective':
            return {
                ...settings,
                objectives: settings.objectives.map((minutes, index) =>
                    index === change.day - 1 ? change.minutes : minutes,
                ),
            };
        case 'day': {
            const others = settings.workingDays.filter((day) => day !== change.day);

            return { ...settings, workingDays: change.worked ? [...others, change.day].sort((a, b) => a - b) : others };
        }
        case 'tint':
            return {
                ...settings,
                issueTypes: settings.issueTypes.map((type) =>
                    type.id === change.type ? { ...type, color: change.color } : type,
                ),
            };
    }
}
