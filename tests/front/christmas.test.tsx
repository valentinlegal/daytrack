// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { isChristmas, useTabIcon } from '../../assets/christmas';
import { useUserMoment } from '../../assets/day/useUserMoment';
import { momentAt } from '../../assets/grid/clock';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TIMEZONE = 'Europe/Paris';

describe('isChristmas', () => {
    // Chaque instant est encore la veille en heure universelle : c'est le fuseau qui compte.
    it.each([
        ['le 14 décembre à 23:59', '2026-12-14T22:59:00Z', false],
        ['le 15 décembre à 00:00', '2026-12-14T23:00:00Z', true],
        ['le 31 décembre à 23:59', '2026-12-31T22:59:00Z', true],
        ['le 1er janvier à 00:00', '2026-12-31T23:00:00Z', false],
    ])('%s dans le fuseau des réglages : Noël, %s', (_, instant, expected) => {
        // Given
        const { date } = momentAt(new Date(instant), TIMEZONE);

        // When
        const christmas = isChristmas(date);

        // Then
        expect(christmas).toBe(expected);
    });
});

describe('la saison d’une page ouverte', () => {
    let root: Root | null = null;

    afterEach(() => {
        act(() => {
            root?.unmount();
        });
        root = null;
        document.head.replaceChildren();
        vi.useRealTimers();
    });

    /**
     * La page comme le serveur l'envoie, icônes de l'année comprises, ouverte à cet instant,
     * et ce que l'application en fait (App.tsx). `svg` : l'adresse de l'icône, que le thème du
     * système a pu recharger (theme.ts).
     */
    function openPage(instant: string, svg: string): HTMLElement {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(new Date(instant));
        document.head.innerHTML = `<link rel="icon" href="${svg}" type="image/svg+xml"><link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">`;
        const container = document.createElement('div');
        function Season() {
            const christmas = isChristmas(useUserMoment(TIMEZONE).date);
            useTabIcon(christmas);

            return christmas ? 'Noël' : 'année';
        }
        act(() => {
            root = createRoot(container);
            root.render(<Season />);
        });

        return container;
    }

    const icons = () =>
        [...document.head.querySelectorAll('link[rel="icon"]')].map((link) => link.getAttribute('href'));

    it.each([
        [
            'passe minuit le 14 décembre',
            '2026-12-14T22:59:00Z',
            '/favicon.svg',
            'Noël',
            ['/favicon-noel.svg', '/favicon-noel-32.png'],
        ],
        [
            'passe minuit le 31 décembre, en gardant le thème de son icône',
            '2026-12-31T22:59:00Z',
            '/favicon.svg?theme=dark',
            'année',
            ['/favicon.svg?theme=dark', '/favicon-32.png'],
        ],
    ])(
        'une page restée ouverte qui %s change de saison, icône de l’onglet comprise',
        (_, instant, svg, season, after) => {
            // Given
            const page = openPage(instant, svg);
            const before = page.textContent;

            // When
            act(() => {
                vi.advanceTimersByTime(60_000);
            });

            // Then
            expect(before).not.toBe(season);
            expect(page.textContent).toBe(season);
            expect(icons()).toEqual(after);
        },
    );
});
