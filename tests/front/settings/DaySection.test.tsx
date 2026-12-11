// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { DaySection, type ObjectiveField } from '../../../assets/settings/DaySection';
import type { Settings, SettingsApi, SettingsResult } from '../../../assets/settings/settingsApi';
import { SettingsEditor } from '../../../assets/settings/settingsEditor';
import { useStore } from '../../../assets/useStore';
import { button, click, description, settle, type } from '../jira/jiraForm';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Un serveur qui applique chaque réglage aussitôt, comme le vrai (src/Settings/UserSettings.php). */
class SavingServer implements SettingsApi {
    readonly received: string[] = [];
    /** Le prochain objectif reste en route, jusqu'à ce que le test le fasse échouer (failHeld). */
    holdObjective = false;
    private failHeldObjective: (() => void) | null = null;

    constructor(private settings: Settings) {}

    failHeld(): void {
        this.failHeldObjective?.();
    }

    read(): Promise<Settings> {
        return Promise.resolve(this.settings);
    }

    setHabitualObjective(day: number, minutes: number): Promise<SettingsResult> {
        this.received.push(`objectif ${String(day)} ${String(minutes)}`);
        if (this.holdObjective) {
            this.holdObjective = false;

            return new Promise((_, reject) => {
                this.failHeldObjective = () => {
                    reject(new Error('réseau'));
                };
            });
        }
        this.settings = {
            ...this.settings,
            objectives: this.settings.objectives.map((other, index) => (index === day - 1 ? minutes : other)),
        };

        return Promise.resolve({ status: 'saved', settings: this.settings });
    }

    setWorkingDay(day: number, worked: boolean): Promise<SettingsResult> {
        this.received.push(`jour ${String(day)} ${worked ? 'allumé' : 'éteint'}`);
        const others = this.settings.workingDays.filter((other) => other !== day);
        this.settings = { ...this.settings, workingDays: worked ? [...others, day].sort((a, b) => a - b) : others };

        return Promise.resolve({ status: 'saved', settings: this.settings });
    }

    recolor(): Promise<SettingsResult> {
        return Promise.reject(new Error('Les teintes ne changent pas ici.'));
    }
}

const FRIDAY_EARLY: Settings = {
    objectives: [450, 450, 450, 450, 390, 450, 450],
    workingDays: [1, 2, 3, 4, 5],
    issueTypes: [],
};

let root: Root | null = null;

afterEach(() => {
    act(() => {
        root?.unmount();
    });
    root = null;
    document.body.innerHTML = '';
});

function Section({ editor, pendingRef }: { editor: SettingsEditor; pendingRef: { current: ObjectiveField | null } }) {
    return <DaySection editor={editor} snapshot={useStore(editor)} pendingRef={pendingRef} />;
}

/** La section Journée, ses réglages lus. */
async function opened(settings: Settings = FRIDAY_EARLY) {
    const server = new SavingServer(settings);
    const editor = new SettingsEditor(server);
    const pendingRef: { current: ObjectiveField | null } = { current: null };
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
        root?.render(<Section editor={editor} pendingRef={pendingRef} />);
        await editor.load();
        await settle();
    });

    return { server, pendingRef };
}

/** Le champ de l'objectif de ce jour, par son nom pour le lecteur d'écran. */
function objective(day: string): HTMLInputElement {
    const found = document.querySelector(`input[aria-label="Objectif du ${day}"]`);
    if (!(found instanceof HTMLInputElement)) {
        throw new Error(`La section n’a pas de champ pour le ${day}.`);
    }

    return found;
}

function fields(): string[] {
    return [...document.querySelectorAll('[aria-label="Objectif de chaque jour travaillé"] input')].map(
        (input) =>
            `${String(input.getAttribute('aria-label'))} ${input instanceof HTMLInputElement ? input.value : ''}`,
    );
}

function errors(): string[] {
    return [...document.querySelectorAll('p[id^="reglages-objectif-refus"]')].map((message) => message.textContent);
}

async function leave(input: HTMLInputElement): Promise<void> {
    await act(async () => {
        input.blur();
        await settle();
    });
}

async function press(input: HTMLInputElement, key: string): Promise<void> {
    await act(async () => {
        input.focus();
        input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        await settle();
    });
}

describe('la section Journée des réglages', () => {
    it('montre sous chaque jour travaillé son objectif, et rien sous les autres', async () => {
        await opened();

        expect(fields()).toEqual([
            'Objectif du lundi 7h30',
            'Objectif du mardi 7h30',
            'Objectif du mercredi 7h30',
            'Objectif du jeudi 7h30',
            'Objectif du vendredi 6h30',
        ]);
        expect(description(objective('lundi'))).toContain('Sous chaque jour travaillé, son objectif, hors pauses.');
    });

    it('enregistre une durée tapée en quittant son champ, et la réécrit sous sa forme habituelle', async () => {
        const { server } = await opened();

        type(objective('jeudi'), '8');
        expect(server.received, 'Rien ne part pendant qu’on tape.').toEqual([]);
        await leave(objective('jeudi'));

        expect(server.received).toEqual(['objectif 4 480']);
        expect(objective('jeudi').value).toBe('8h00');
    });

    it('n’envoie pas une durée tapée égale à celle qui est enregistrée', async () => {
        const { server } = await opened();

        type(objective('vendredi'), '6,5');
        await leave(objective('vendredi'));

        expect(server.received).toEqual([]);
        expect(objective('vendredi').value).toBe('6h30');
    });

    it('enregistre aussitôt un quart d’heure de plus ou de moins par ↑ et ↓', async () => {
        const { server } = await opened();

        await press(objective('lundi'), 'ArrowUp');
        await press(objective('vendredi'), 'ArrowDown');

        expect(server.received).toEqual(['objectif 1 465', 'objectif 5 375']);
        expect([objective('lundi').value, objective('vendredi').value]).toEqual(['7h45', '6h15']);
    });

    it('met en erreur une durée refusée, et dit le refus une seule fois sous la rangée', async () => {
        const { server } = await opened();

        type(objective('jeudi'), '6h20');
        await leave(objective('jeudi'));
        type(objective('vendredi'), '6h50');
        await leave(objective('vendredi'));

        expect(server.received).toEqual([]);
        expect(errors()).toEqual(["L'objectif se règle au quart d'heure."]);
        expect(objective('vendredi').getAttribute('aria-invalid')).toBe('true');
        expect(description(objective('vendredi'))).toContain("L'objectif se règle au quart d'heure.");
        expect(objective('lundi').getAttribute('aria-invalid')).toBeNull();
    });

    it('retient la page sur une durée refusée, le curseur dans son champ', async () => {
        const { pendingRef } = await opened();
        type(objective('mercredi'), 'sept heures');

        let kept = true;
        act(() => {
            kept = pendingRef.current?.commit() ?? true;
        });

        expect(kept).toBe(false);
        expect(document.activeElement).toBe(objective('mercredi'));
        expect(errors()).toEqual(['Indiquez une durée, comme 7h30.']);
    });

    it('rend à un jour recoché l’objectif qu’il avait', async () => {
        const { server } = await opened();

        await click(button('V'));
        expect(fields()).not.toContain('Objectif du vendredi 6h30');
        await click(button('V'));

        expect(server.received).toEqual(['jour 5 éteint', 'jour 5 allumé']);
        expect(objective('vendredi').value).toBe('6h30');
    });

    it('réessaie en partant l’objectif dont l’envoi échoue pendant qu’on décoche et recoche son jour', async () => {
        // Given
        const { server, pendingRef } = await opened();
        server.holdObjective = true;
        await press(objective('vendredi'), 'ArrowDown');
        await click(button('V'));
        await click(button('V'));
        await act(async () => {
            server.failHeld();
            await settle();
        });

        // When
        let kept = false;
        await act(async () => {
            kept = pendingRef.current?.commit() ?? false;
            await settle();
        });

        // Then
        expect(objective('vendredi').value, 'Le champ garde la durée qui n’a pas abouti.').toBe('6h15');
        expect(kept).toBe(true);
        expect(server.received).toEqual(['objectif 5 375', 'jour 5 allumé', 'objectif 5 375']);
    });
});
