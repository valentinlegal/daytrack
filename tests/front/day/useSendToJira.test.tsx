// @vitest-environment jsdom
import { act, createRef, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STALE_SEND } from '../../../assets/day/sendView';
import { type SendToJira, useSendToJira } from '../../../assets/day/useSendToJira';
import { fill } from '../../../assets/grid/changes';
import { type DayApi, DaySession, tabMemory } from '../../../assets/grid/daySession';
import { work } from '../../../assets/grid/grid';
import { memoryStorage, minutes } from '../grid/support';
import { DATE, SlowServer } from './gridBench';

/**
 * L'envoi sur Jira de la journée affichée, quand elle change ailleurs : la fenêtre du bouton
 * Jira qui garde ce qu'elle montrait en s'ouvrant, celle qu'on demande pendant une
 * relecture, et une journée qu'un autre onglet envoie. Le crochet est monté seul, sur une
 * vraie DaySession et le faux serveur des journées. La fenêtre se prouve dans Chromium
 * (tests/e2e/send.spec.ts), et ce qu'elle propose après un jeton refusé dans
 * SendWindow.test.tsx.
 */

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NO_BUTTON = createRef<HTMLButtonElement>();
const NO_CANVAS = createRef<HTMLCanvasElement>();

function Probe({
    session,
    notify,
    onRender,
}: {
    session: DaySession;
    notify: (text: string) => void;
    onRender: (send: SendToJira) => void;
}) {
    const { day } = useSyncExternalStore(
        (listener) => session.subscribe(listener),
        () => session.current(),
    );
    onRender(
        useSendToJira({
            currentDate: () => session.date,
            session,
            day,
            buttonRef: NO_BUTTON,
            confettiRef: NO_CANVAS,
            notify: (message) => {
                notify(message?.text ?? '');
            },
            flush: () => Promise.resolve(true),
            onWindowOpen: () => undefined,
        }),
    );

    return null;
}

/** Échap, ou un appui ailleurs : ce qui renonce à une fenêtre demandée pendant une attente. */
const RENOUNCING = [
    { name: 'Échap', event: () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }) },
    { name: 'un appui ailleurs', event: () => new Event('pointerdown', { bubbles: true }) },
];

describe('useSendToJira, la journée changée ailleurs', () => {
    let root: Root;
    let slow: SlowServer;
    let seen: SendToJira | null;
    let notices: string[];

    beforeEach(() => {
        slow = new SlowServer();
        seen = null;
        notices = [];
        const container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => {
            root.unmount();
        });
        vi.useRealTimers();
    });

    /** Le jour affiché, un ticket SHOP-482 d'une heure posé, tel que l'onglet l'ouvre. */
    async function openDay(api: DayApi = slow.api): Promise<DaySession> {
        await elsewhere(['09:00', '09:15', '09:30', '09:45'], 'SHOP-482');

        return reopen(api);
    }

    /** Une session neuve sur le même jour : un changement de jour, ou les flèches du navigateur. */
    function reopen(api: DayApi = slow.api): DaySession {
        return new DaySession(slow.server.read(DATE), api, tabMemory(memoryStorage()));
    }

    /** Un autre onglet écrit sur la journée. */
    async function elsewhere(quarters: readonly string[], ticket: string): Promise<void> {
        const other = new DaySession(slow.server.read(DATE), slow.server.api(), tabMemory(memoryStorage()));
        await other.apply(fill(quarters.map(minutes), work(ticket)));
    }

    function show(session: DaySession): void {
        act(() => {
            root.render(
                <Probe
                    session={session}
                    notify={(text) => {
                        notices.push(text);
                    }}
                    onRender={(rendered) => {
                        seen = rendered;
                    }}
                />,
            );
        });
    }

    function send(): SendToJira {
        if (seen === null) {
            throw new Error('Le crochet n’est pas monté.');
        }

        return seen;
    }

    /** Un pas, puis tout ce qui en découle sans rien attendre de retenu : réponses, rendus, effets. */
    async function run(step: () => unknown): Promise<void> {
        await act(async () => {
            await step();
            await new Promise((resolve) => setImmediate(resolve));
        });
    }

    /** Le bouton Jira de la barre. */
    const button = () =>
        run(() => {
            send().onButton();
        });
    /** « Envoyer sur Jira » dans la confirmation. */
    const confirm = () =>
        run(() => {
            send().start();
        });
    const tickets = () => send().rows.map((row) => row.ticket);
    const sends = () => slow.requests.filter((request) => request.kind === 'send').length;

    it('montre sous la confirmation la journée relue, mais n’envoie pas celle qu’elle ne montrait pas en s’ouvrant', async () => {
        // Given : la confirmation ouverte, un ticket s'ajoute ailleurs, relu au retour sur la page.
        const session = await openDay();
        show(session);
        await button();
        await run(() => elsewhere(['14:00'], 'OPS-7'));
        await run(() => session.refresh());
        expect(send().openKind).toBe('confirm');
        expect(tickets()).toEqual(['SHOP-482', 'OPS-7']);

        // When
        await confirm();

        // Then : rien ne part, et le message le dit ; rouverte, elle envoie ce qu'elle montre.
        expect(sends()).toBe(0);
        expect(slow.server.read(DATE).send.state).toBe('unsent');
        expect(notices).toEqual([STALE_SEND]);
        await button();
        await confirm();
        expect(slow.server.read(DATE).send.state).toBe('sent');
    });

    it('ouvre la confirmation sur la journée relue quand la relecture est encore en route, et l’envoie', async () => {
        // Given : la relecture du retour sur la page est en route.
        const session = await openDay();
        show(session);
        await elsewhere(['14:00'], 'OPS-7');
        slow.hold();
        await run(() => {
            void session.refresh();
        });

        // When
        await button();
        expect(send().openKind).toBeNull();
        await run(() => {
            slow.release();
        });

        // Then
        expect(send().openKind).toBe('confirm');
        expect(tickets()).toEqual(['SHOP-482', 'OPS-7']);
        await confirm();
        expect(slow.server.read(DATE).send.state).toBe('sent');
    });

    for (const { name, event } of RENOUNCING) {
        it(`renonce à la confirmation demandée pendant une relecture, par ${name}`, async () => {
            // Given
            const session = await openDay();
            show(session);
            slow.hold();
            await run(() => {
                void session.refresh();
            });
            await button();

            // When
            await run(() => {
                document.body.dispatchEvent(event());
            });
            await run(() => {
                slow.release();
            });

            // Then : la relecture arrivée ne l'ouvre pas ; le bouton l'ouvre de nouveau.
            expect(send().openKind).toBeNull();
            await button();
            expect(send().openKind).toBe('confirm');
        });
    }

    it('ne remontre pas la confirmation d’une journée quittée puis retrouvée, et rouverte, l’envoie', async () => {
        // Given
        show(await openDay());
        await button();

        // When : Suivant, puis Précédent, la rouvrent dans une session neuve.
        show(reopen());

        // Then
        expect(send().openKind).toBeNull();
        await button();
        await confirm();
        expect(slow.server.read(DATE).send.state).toBe('sent');
    });

    it('ferme le résultat d’un envoi quand la journée a changé ailleurs : il parlerait d’autres tickets', async () => {
        // Given : un envoi en échec, son résultat ouvert.
        const session = await openDay();
        show(session);
        slow.server.setJiraDown(true);
        await button();
        await confirm();
        expect(send().openKind).toBe('result');

        // When
        await run(() => elsewhere(['14:00'], 'OPS-7'));
        await run(() => session.refresh());

        // Then : le bouton repart de la confirmation.
        expect(send().openKind).toBeNull();
        await button();
        expect(send().openKind).toBe('confirm');
    });

    it('ferme le détail d’un envoi quand la journée a changé ailleurs : il dirait envoyé ce qui ne l’est pas', async () => {
        // Given : la journée envoyée, son détail ouvert.
        const session = await openDay();
        show(session);
        await button();
        await confirm();
        await button();
        expect(send().openKind).toBe('detail');

        // When
        await run(() => elsewhere(['14:00'], 'OPS-7'));
        await run(() => session.refresh());

        // Then
        expect(send().openKind).toBeNull();
    });

    it('relit la journée qu’un autre onglet envoie jusqu’à ce que l’envoi finisse, sans attendre un autre retour', async () => {
        // Given : ce que le serveur dit d'une journée qu'un autre onglet envoie, jusqu'à ce qu'il ait fini.
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let other = true;
        const api: DayApi = {
            ...slow.api,
            read: async (date) => {
                const day = await slow.api.read(date);

                return other ? { ...day, send: { ...day.send, state: 'sending' } } : day;
            },
        };
        const session = await openDay(api);
        show(session);
        const reads = () => slow.requests.filter((request) => request.kind === 'read').length;

        // When : le retour sur la page relit la journée, puis l'envoi de l'autre onglet finit.
        await run(() => session.refresh());
        expect(send().view.busy).toBe(true);
        await run(() => vi.runOnlyPendingTimersAsync());
        await run(() => vi.runOnlyPendingTimersAsync());
        expect(reads()).toBe(3);
        other = false;
        await reopen(slow.server.api()).sendToJira();
        await run(() => vi.runOnlyPendingTimersAsync());

        // Then : la journée envoyée s'affiche, et ne se relit plus.
        expect(send().status.state).toBe('sent');
        expect(send().view.busy).toBe(false);
        await run(() => vi.runOnlyPendingTimersAsync());
        expect(reads()).toBe(4);
    });
});
