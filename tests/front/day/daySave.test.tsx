// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { allSaved, useDaySave, useLeaveDay } from '../../../assets/day/useDaySave';
import { FavoriteList } from '../../../assets/favorites/favoriteList';
import { fill } from '../../../assets/grid/changes';
import { tabMemory } from '../../../assets/grid/daySession';
import { DaySessions } from '../../../assets/grid/daySessions';
import { work } from '../../../assets/grid/grid';
import { FakeFavoritesServer } from '../favorites/fakeFavoritesServer';
import { FakeDayServer, type Transport } from '../grid/fakeDayServer';
import { memoryStorage, minutes } from '../grid/support';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Ctrl/⌘+S sur la journée : il attend ce qui part déjà, du jour affiché comme de celui qu'on
 * vient de quitter, et ne dit « Toutes les modifications sont enregistrées. » que si rien
 * n'a été refusé entre-temps ; le geste refusé dit lui-même pourquoi. Une fenêtre ouverte
 * s'enregistre comme par Entrée, et la fenêtre d'envoi le retient.
 *
 * Partir pour les réglages attend de même, après les fenêtres ouvertes : un refus garde la
 * journée, qui le dit.
 */

const DATE = '2026-10-06';
const NEXT = '2026-10-07';
const NINE = fill([minutes('09:00')], work('SHOP-482'));

/** Les journées d'un onglet, dont les écritures attendent release() ; les lectures passent. */
function heldDays(writes?: Transport) {
    const server = new FakeDayServer();
    const waiting: (() => void)[] = [];
    const held: Transport = (request, handle) =>
        request.kind === 'read'
            ? Promise.resolve(handle())
            : new Promise((resolve) => {
                  waiting.push(() => {
                      resolve(handle());
                  });
              });
    const sessions = new DaySessions(server.api(writes ?? held), tabMemory(memoryStorage()));

    return {
        sessions,
        release: () => {
            waiting.splice(0).forEach((resolve) => {
                resolve();
            });
        },
    };
}

/** Une écriture qui n'atteint pas le serveur. */
const broken: Transport = (request, handle) =>
    request.kind === 'read' ? Promise.resolve(handle()) : Promise.reject(new TypeError('Failed to fetch'));

async function loadedFavorites(): Promise<{ list: FavoriteList; server: FakeFavoritesServer }> {
    const server = new FakeFavoritesServer();
    server.seed('OPS-12');
    const list = new FavoriteList(server.api());
    await list.load();

    return { list, server };
}

/** Ce que rend la promesse, ou null si elle attend encore après un tour de la boucle. */
async function settledYet(promise: Promise<boolean>): Promise<boolean | null> {
    return Promise.race([promise, new Promise<null>((resolve) => setTimeout(resolve, 0, null))]);
}

describe('l’attente de ce qui part encore', () => {
    it('attend l’écriture en route du jour affiché, puis dit que tout est enregistré', async () => {
        // Given
        const { sessions, release } = heldDays();
        const shown = await sessions.open(DATE);
        const { list } = await loadedFavorites();
        void shown?.apply(NINE);

        // When
        const saved = allSaved([...sessions.writing(), list]);
        const beforeAnswer = await settledYet(saved);
        release();

        // Then
        expect(beforeAnswer).toBeNull();
        await expect(saved).resolves.toBe(true);
        expect(shown?.current().day.version).toBe(1);
    });

    it('attend aussi l’écriture du jour qu’on vient de quitter', async () => {
        // Given
        const { sessions, release } = heldDays();
        const left = await sessions.open(DATE);
        const { list } = await loadedFavorites();
        void left?.apply(NINE);
        await sessions.open(NEXT);

        // When
        const saved = allSaved([...sessions.writing(), list]);
        const beforeAnswer = await settledYet(saved);
        release();

        // Then
        expect(beforeAnswer).toBeNull();
        await expect(saved).resolves.toBe(true);
    });

    it('se tait quand l’écriture en route est refusée', async () => {
        // Given
        const { sessions } = heldDays(broken);
        const shown = await sessions.open(DATE);
        const { list } = await loadedFavorites();
        const gesture = shown?.apply(NINE);

        // When
        const saved = await allSaved([...sessions.writing(), list]);

        // Then
        await expect(gesture).resolves.toMatchObject({ kind: 'failed' });
        expect(saved).toBe(false);
    });

    it('se tait quand un favori en route est refusé', async () => {
        // Given
        const { sessions } = heldDays();
        await sessions.open(DATE);
        const { list, server } = await loadedFavorites();
        server.broken = 'before';
        void list.add('SHOP-482');

        // When
        const saved = await allSaved([...sessions.writing(), list]);

        // Then
        expect(saved).toBe(false);
    });

    it('dit que tout est enregistré après un refus d’avant, que l’écran a déjà dit', async () => {
        // Given
        const { sessions } = heldDays(broken);
        const shown = await sessions.open(DATE);
        const { list } = await loadedFavorites();
        await shown?.apply(NINE);

        // When
        const saved = await allSaved([...sessions.writing(), list]);

        // Then
        expect(saved).toBe(true);
    });

    it('n’attend rien quand une fenêtre ouverte refuse de s’enregistrer', async () => {
        // Given
        const { sessions } = heldDays();
        const shown = await sessions.open(DATE);
        const { list } = await loadedFavorites();
        void shown?.apply(NINE);

        // When
        const saved = await settledYet(allSaved([...sessions.writing(), list], () => Promise.resolve(false)));

        // Then
        expect(saved).toBe(false);
    });

    it('compte un refus arrivé pendant que les fenêtres ouvertes s’enregistrent', async () => {
        // Given
        const { sessions } = heldDays();
        await sessions.open(DATE);
        const { list, server } = await loadedFavorites();
        server.broken = 'before';
        void list.add('SHOP-482');

        // When : les fenêtres s'enregistrent le temps que le favori soit refusé.
        const saved = await allSaved([...sessions.writing(), list], async () => {
            await list.settled();

            return true;
        });

        // Then
        expect(saved).toBe(false);
    });
});

function Leaving({ options }: { options: Parameters<typeof useLeaveDay>[0] }) {
    useLeaveDay(options);

    return null;
}

describe('le départ vers les réglages', () => {
    let root: Root | null = null;

    afterEach(() => {
        act(() => {
            root?.unmount();
        });
        root = null;
    });

    /** La journée, une écriture en route ; l'application part par leaveRef, qui rend le départ. */
    async function departing() {
        const days = heldDays();
        const shown = await days.sessions.open(DATE);
        const { list } = await loadedFavorites();
        void shown?.apply(NINE);
        const leaveRef = { current: () => Promise.resolve(true) };
        const container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        act(() => {
            root?.render(
                <Leaving options={{ sessions: days.sessions, list, flush: () => Promise.resolve(true), leaveRef }} />,
            );
        });
        const leave = () => {
            let left: Promise<boolean> = Promise.resolve(false);
            act(() => {
                left = leaveRef.current();
            });

            return left;
        };
        const answer = async (left: Promise<boolean>) => {
            await settledYet(left);
            await act(async () => {
                days.release();
                await left;
            });
        };

        return { leave, answer };
    }

    it.each([
        ['un appui', () => new Event('pointerdown', { bubbles: true })],
        ['une touche', () => new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })],
    ])('y renonce aussitôt sur %s pendant l’attente : ce geste agit sur la journée', async (_, gesture) => {
        // Given
        const { leave, answer } = await departing();
        const left = leave();

        // When
        act(() => {
            document.body.dispatchEvent(gesture());
        });
        const beforeAnswer = await settledYet(left);
        await answer(left);

        // Then
        expect(beforeAnswer).toBe(false);
    });

    it('part quand même après une touche de modification seule, comme Cmd+Tab qui commence', async () => {
        // Given
        const { leave, answer } = await departing();
        const left = leave();

        // When
        act(() => {
            document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Meta', bubbles: true }));
        });
        await answer(left);

        // Then
        await expect(left).resolves.toBe(true);
    });

    it('ne part qu’une fois : un nouveau départ pendant l’attente remplace aussitôt le premier', async () => {
        // Given
        const { leave, answer } = await departing();
        const first = leave();

        // When
        const again = leave();
        const firstBeforeAnswer = await settledYet(first);
        await answer(again);

        // Then
        expect(firstBeforeAnswer).toBe(false);
        await expect(again).resolves.toBe(true);
    });
});

/** Une file qui attend release() ; refuse() y compte un geste refusé. */
function heldQueue() {
    let release: () => void = () => undefined;
    const settled = new Promise<void>((resolve) => {
        release = resolve;
    });
    let refused = 0;

    return {
        queue: { settled: () => settled, refusals: () => refused },
        release,
        refuse: () => {
            refused += 1;
        },
    };
}

type Options = Parameters<typeof useDaySave>[0];

function Probe({ options }: { options: Options }) {
    useDaySave(options);

    return null;
}

const FORM = { key: 1, favorite: null, draft: 'OPS-12', error: null, refused: 0, sending: false };

describe('Ctrl/⌘+S sur la journée', () => {
    let root: Root | null = null;

    afterEach(() => {
        act(() => {
            root?.unmount();
        });
        root = null;
    });

    /** L'écran, dans cet état ; rendu de nouveau par show() quand il change. */
    function screen(change: Partial<Options> = {}) {
        const day = heldQueue();
        const options: Options = {
            date: DATE,
            reading: false,
            sessions: { writing: () => [day.queue] },
            list: { settled: () => Promise.resolve(), refusals: () => 0 },
            editing: { window: null, notify: vi.fn() },
            favorites: { form: null, submit: vi.fn() },
            objectiveOpen: false,
            flush: vi.fn(() => Promise.resolve(true)),
            sendOpen: false,
            ...change,
        };
        const container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        const show = (next: Partial<Options> = {}) => {
            act(() => {
                root?.render(<Probe options={{ ...options, ...next }} />);
            });
        };
        show();

        return { options, day, show };
    }

    async function pressSave(target: EventTarget = document.body): Promise<void> {
        await act(async () => {
            target.dispatchEvent(
                new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }),
            );
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }

    async function answer(release: () => void): Promise<void> {
        await act(async () => {
            release();
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }

    it('dit que tout est enregistré une fois arrivé ce qui part, sans « Annuler »', async () => {
        // Given
        const { options, day } = screen();

        // When
        await pressSave();
        const beforeAnswer = vi.mocked(options.editing.notify).mock.calls.length;
        await answer(day.release);

        // Then
        expect(beforeAnswer).toBe(0);
        expect(options.editing.notify).toHaveBeenCalledWith({
            ticket: null,
            text: 'Toutes les modifications sont enregistrées.',
            undo: false,
        });
    });

    it('ne dit rien sur le jour où l’on est passé pendant l’attente', async () => {
        // Given
        const { options, day, show } = screen();
        await pressSave();

        // When
        show({ date: NEXT });
        await answer(day.release);

        // Then
        expect(options.editing.notify).not.toHaveBeenCalled();
    });

    it('ne dit rien par-dessus une fenêtre ouverte pendant l’attente', async () => {
        // Given
        const { options, day, show } = screen();
        await pressSave();

        // When
        show({ objectiveOpen: true });
        await answer(day.release);

        // Then
        expect(options.editing.notify).not.toHaveBeenCalled();
    });

    it('ne dit rien sous un envoi parti pendant l’attente', async () => {
        // Given
        const { options, day, show } = screen();
        await pressSave();

        // When
        show({ sendOpen: true });
        await answer(day.release);

        // Then
        expect(options.editing.notify).not.toHaveBeenCalled();
    });

    it('ne dit rien pendant que la journée se lit : un geste y attend, hors de toute file', async () => {
        // Given
        const { options, day } = screen({ reading: true });

        // When
        await pressSave();
        await answer(day.release);

        // Then
        expect(options.editing.notify).not.toHaveBeenCalled();
    });

    it('enregistre le formulaire d’un favori comme Entrée, sans autre message', async () => {
        // Given
        const { options, day } = screen({ favorites: { form: FORM, submit: vi.fn() } });

        // When
        await pressSave();
        await answer(day.release);

        // Then
        expect(options.favorites.submit).toHaveBeenCalledTimes(1);
        expect(options.flush).not.toHaveBeenCalled();
        expect(options.editing.notify).not.toHaveBeenCalled();
    });

    it('enregistre l’objectif du jour ouvert, sans autre message', async () => {
        // Given
        const { options, day } = screen({ objectiveOpen: true });

        // When
        await pressSave();
        await answer(day.release);

        // Then
        expect(options.flush).toHaveBeenCalledTimes(1);
        expect(options.editing.notify).not.toHaveBeenCalled();
    });

    it('ne fait rien, la fenêtre d’envoi ouverte', async () => {
        // Given
        const { options, day } = screen({ sendOpen: true, objectiveOpen: true });

        // When
        await pressSave();
        await answer(day.release);

        // Then
        expect(options.flush).not.toHaveBeenCalled();
        expect(options.editing.notify).not.toHaveBeenCalled();
    });

    it('ne refait rien de ce qu’un champ a déjà pris pour Entrée', async () => {
        // Given
        const { options, day } = screen({ objectiveOpen: true });
        const field = document.createElement('input');
        field.addEventListener('keydown', (event) => {
            event.preventDefault();
        });
        document.body.append(field);

        // When
        await pressSave(field);
        await answer(day.release);

        // Then
        expect(options.flush).not.toHaveBeenCalled();
        field.remove();
    });
});
