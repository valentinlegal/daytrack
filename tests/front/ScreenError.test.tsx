// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScreenErrorBoundary } from '../../assets/ScreenError';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Broken(): never {
    throw new Error('Jeton-de-test-0102 introuvable dans /app/assets/day/Grid.tsx');
}

function render(children: React.ReactNode): HTMLElement {
    const container = document.createElement('div');
    document.body.append(container);
    act(() => {
        createRoot(container).render(<ScreenErrorBoundary>{children}</ScreenErrorBoundary>);
    });

    return container;
}

describe('ScreenErrorBoundary', () => {
    beforeEach(() => {
        document.title = 'DayTrack';
        // React écrit l'erreur attrapée dans la console : c'est elle qui en donne la cause.
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.body.innerHTML = '';
    });

    it("rend l'écran tant que rien ne lève", () => {
        const container = render(<p>La journée</p>);

        expect(container.textContent).toBe('La journée');
        expect(document.title).toBe('DayTrack');
    });

    it("remplace l'écran arrêté par la page d'erreur, lue dès qu'elle paraît", () => {
        const container = render(<Broken />);

        const alert = container.querySelector('[role="alert"]');
        expect(alert?.querySelector('h1')?.textContent).toBe("Erreur d'affichage");
        expect(alert?.textContent).toContain(
            "L'écran de DayTrack s'est arrêté sur une erreur. Rechargez la page pour reprendre.",
        );
        expect(alert?.textContent).toContain("Si l'erreur revient, la console du navigateur en donne la cause.");
        expect(document.title).toBe("DayTrack, erreur d'affichage");
        expect(container.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toBe('DayTrack');
    });

    it('ramène à la journée, ou recharge la page', () => {
        const container = render(<Broken />);

        const back = container.querySelector('a');
        expect(back?.textContent).toBe('Retour à la journée');
        expect(back?.getAttribute('href')).toBe('/');
        const reload = container.querySelector('button');
        expect(reload?.textContent).toBe('Recharger la page');
        expect(reload?.dataset.variant).toBe('primary');
    });

    it("ne dit rien de l'erreur", () => {
        const container = render(<Broken />);

        expect(container.innerHTML).not.toContain('Jeton-de-test');
        expect(container.innerHTML).not.toContain('Grid.tsx');
    });
});
