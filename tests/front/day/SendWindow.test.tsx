// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SendWindow } from '../../../assets/day/SendWindow';
import { NOTHING_SENT } from '../../../assets/grid/send';
import type { JiraState } from '../../../assets/jira/jiraStatus';
import { TicketsProvider } from '../../../assets/jira/TicketsContext';
import '../jsdom';
import { SlowJira } from './gridBench';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Un envoi dont Jira a refusé le jeton : rien n'est parti. */
const REFUSED = {
    ...NOTHING_SENT,
    state: 'failed',
    attemptedAt: { date: '2026-10-06', time: '18:00' },
    failure: 'refused',
} as const;

/**
 * Le résultat d'un envoi refusé pour son jeton propose ce qu'il y a à faire maintenant,
 * d'après la connexion à Jira telle que l'écran la connaît, pas d'après l'envoi passé.
 */
const CHOICES: { jira: JiraState; when: string; offered: string; hidden: string }[] = [
    {
        jira: 'refused',
        when: 'tant que Jira le refuse',
        offered: 'Mettre à jour le jeton',
        hidden: "Réessayer l'envoi",
    },
    { jira: 'connected', when: 'une fois remplacé', offered: "Réessayer l'envoi", hidden: 'Mettre à jour le jeton' },
];

describe('le résultat d’un envoi refusé pour son jeton', () => {
    let root: Root;

    beforeEach(() => {
        const container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => {
            root.unmount();
        });
    });

    function buttons(): (string | null)[] {
        return [...document.querySelectorAll('[role="dialog"] button')].map((button) => button.textContent);
    }

    for (const { jira, when, offered, hidden } of CHOICES) {
        it(`propose « ${offered} » ${when}`, () => {
            // Given : la connexion à Jira, telle que l'écran la connaît maintenant.
            const tickets = new SlowJira();

            // When
            act(() => {
                root.render(
                    <TicketsProvider book={tickets.book} state={jira}>
                        <SendWindow
                            kind="result"
                            date="2026-10-06"
                            status={REFUSED}
                            rows={[{ ticket: 'SHOP-482', minutes: 60 }]}
                            worked={60}
                            hasPause={false}
                            anchor={createRef<HTMLButtonElement>()}
                            onClose={() => undefined}
                            onSend={() => undefined}
                            onUpdateToken={() => undefined}
                            returnFocus={() => undefined}
                        />
                    </TicketsProvider>,
                );
            });

            // Then
            expect(buttons()).toContain(offered);
            expect(buttons()).not.toContain(hidden);
        });
    }
});
