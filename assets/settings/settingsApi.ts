import { isRecord } from '../grid/json';
import { type Refused, refused, serverApi } from '../serverApi';
import { isTint, type Tint } from './tints';

/** Un type de ticket rencontré dans les saisies ou les favoris, et sa teinte. */
export interface IssueTypeSetting {
    readonly id: string;
    readonly name: string;
    readonly color: Tint;
}

/** Les réglages que garde le serveur (src/Settings/UserSettings.php). */
export interface Settings {
    /** L'objectif habituel de chaque jour, du lundi au dimanche, en minutes. */
    readonly objectives: readonly number[];
    /** En jours de la semaine ISO, du lundi (1) au dimanche (7), dans l'ordre. */
    readonly workingDays: readonly number[];
    /** Du plus utilisé au moins utilisé. */
    readonly issueTypes: readonly IssueTypeSetting[];
}

export type SettingsResult =
    /** Enregistré, ou rien à changer (un type disparu entre-temps) : voici les réglages à jour. */
    { readonly status: 'saved'; readonly settings: Settings } | Refused;

/** L'API des réglages, vue de la page. Une panne — réseau, erreur du serveur — lève. */
export interface SettingsApi {
    read(): Promise<Settings>;
    /** L'objectif habituel d'un jour de la semaine ISO, du lundi (1) au dimanche (7). */
    setHabitualObjective(day: number, minutes: number): Promise<SettingsResult>;
    setWorkingDay(day: number, worked: boolean): Promise<SettingsResult>;
    recolor(type: string, color: Tint): Promise<SettingsResult>;
}

/** L'API des réglages (src/Controller/Api/SettingsController.php). */
export function httpSettingsApi(fetcher?: typeof fetch): SettingsApi {
    const BASE = '/api/settings';
    const server = serverApi(fetcher);

    const saved = (json: unknown) => ({ status: 'saved', settings: readSettings(json) }) as const;
    // Un type que la base n'a plus (404) ne change rien : la réponse rend les réglages.
    const write = (target: string, body: unknown) =>
        server.request<SettingsResult>('PUT', target, { 200: saved, 404: saved, 422: refused }, { body });

    return {
        read: () => server.read(BASE, readSettings),
        setHabitualObjective: (day, minutes) =>
            write(`${BASE}/habitual-objective/${String(day)}`, { objective: minutes }),
        setWorkingDay: (day, worked) => write(`${BASE}/working-days/${String(day)}`, { worked }),
        recolor: (type, color) => write(`${BASE}/issue-types/${encodeURIComponent(type)}`, { color }),
    };
}

export function readSettings(json: unknown): Settings {
    if (
        !isRecord(json) ||
        !Array.isArray(json.objectives) ||
        !Array.isArray(json.workingDays) ||
        !Array.isArray(json.issueTypes)
    ) {
        throw new TypeError("L'API ne décrit pas les réglages.");
    }
    const objectives = json.objectives.filter((minutes: unknown): minutes is number => typeof minutes === 'number');
    if (objectives.length !== 7 || objectives.length !== json.objectives.length) {
        throw new TypeError("L'API ne décrit pas l'objectif de chaque jour.");
    }
    const workingDays = json.workingDays.filter((day: unknown): day is number => typeof day === 'number');
    if (workingDays.length !== json.workingDays.length) {
        throw new TypeError("L'API ne décrit pas les jours travaillés.");
    }

    return {
        objectives,
        workingDays,
        issueTypes: json.issueTypes.map((type: unknown) => {
            if (
                !isRecord(type) ||
                typeof type.id !== 'string' ||
                typeof type.name !== 'string' ||
                !isTint(type.color)
            ) {
                throw new TypeError("L'API ne décrit pas un type de ticket.");
            }

            return { id: type.id, name: type.name, color: type.color };
        }),
    };
}

/** L'objectif habituel d'un jour de la semaine ISO, du lundi (1) au dimanche (7). */
export function objectiveOf(settings: Settings, day: number): number {
    const minutes = settings.objectives[day - 1];
    if (minutes === undefined) {
        throw new RangeError(`Un jour de la semaine va de 1 à 7, pas ${String(day)}.`);
    }

    return minutes;
}
