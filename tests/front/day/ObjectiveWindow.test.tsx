// @vitest-environment jsdom
import { act, createRef, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Measurable } from '../../../assets/components/Popover';
import { ObjectiveWindow, type OpenWindow } from '../../../assets/day/ObjectiveWindow';
import { DaySession, tabMemory } from '../../../assets/grid/daySession';
import { FakeDayServer } from '../grid/fakeDayServer';
import { memoryStorage } from '../grid/support';
import '../jsdom';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * La fenêtre Objectif restée ouverte pendant qu'un autre onglet change l'objectif du jour,
 * relu au retour sur la page : elle suit le nouveau, ou garde ce qu'on y a tapé, et le dit.
 */

const DATE = '2026-10-06';
const STALE = 'La journée a changé entre-temps. Vérifiez, puis enregistrez de nouveau.';
const ANCHOR = createRef<Measurable>();
const FLUSH = createRef<OpenWindow>();

function Probe({ session, onClose }: { session: DaySession; onClose: () => void }) {
    const { day } = useSyncExternalStore(
        (listener) => session.subscribe(listener),
        () => session.current(),
    );

    return (
        <ObjectiveWindow
            open
            session={session}
            day={day}
            now={null}
            tense="past"
            anchor={ANCHOR}
            alignOffset={0}
            flushRef={FLUSH}
            onClose={onClose}
        />
    );
}

describe('la fenêtre Objectif, l’objectif changé ailleurs', () => {
    let root: Root;
    let server: FakeDayServer;
    let session: DaySession;
    let closed: number;

    beforeEach(async () => {
        server = new FakeDayServer();
        await elsewhere(60);
        session = new DaySession(server.read(DATE), server.api(), tabMemory(memoryStorage()));
        closed = 0;
        const container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        act(() => {
            root.render(
                <Probe
                    session={session}
                    onClose={() => {
                        closed += 1;
                    }}
                />,
            );
        });
    });

    afterEach(() => {
        act(() => {
            root.unmount();
        });
    });

    /** Un autre onglet choisit l'objectif du jour. */
    async function elsewhere(objective: number): Promise<void> {
        await new DaySession(server.read(DATE), server.api(), tabMemory(memoryStorage())).setObjective(objective);
    }

    function dialog(): HTMLElement {
        const found = document.querySelector<HTMLElement>('[role="dialog"]');
        if (found === null) {
            throw new Error('La fenêtre Objectif n’est pas ouverte.');
        }

        return found;
    }

    function field(): HTMLInputElement {
        const found = dialog().querySelector('input');
        if (found === null) {
            throw new Error('La fenêtre Objectif n’a pas de champ.');
        }

        return found;
    }

    function button(name: string): HTMLButtonElement {
        const found = [...dialog().querySelectorAll('button')].find((candidate) => candidate.textContent === name);
        if (found === undefined) {
            throw new Error(`La fenêtre Objectif n’a pas de bouton « ${name} ».`);
        }

        return found;
    }

    /** Tape dans le champ, comme le navigateur : sous la copie que React en garde. */
    function type(value: string): void {
        act(() => {
            Reflect.set(HTMLInputElement.prototype, 'value', value, field());
            field().dispatchEvent(new Event('input', { bubbles: true }));
        });
    }

    async function returnToPage(): Promise<void> {
        await act(() => session.refresh());
    }

    it('montre l’objectif choisi ailleurs quand rien n’y est tapé, et dit que la journée a changé', async () => {
        // Given
        expect(field().value).toBe('1h00');

        // When
        await elsewhere(120);
        await returnToPage();

        // Then
        expect(field().value).toBe('2h00');
        expect(dialog().textContent).toContain(STALE);
    });

    it('garde ce qu’on y a tapé, dit que la journée a changé, et l’enregistre', async () => {
        // Given
        type('3h00');

        // When
        await elsewhere(240);
        await returnToPage();

        // Then
        expect(field().value).toBe('3h00');
        expect(dialog().textContent).toContain(STALE);
        await act(async () => {
            button('Enregistrer').click();
            await session.settled();
        });
        expect(server.read(DATE).objective).toBe(180);
        expect(closed).toBe(1);
    });
});
