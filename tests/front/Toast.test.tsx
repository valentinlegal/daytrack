// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { Toast, type ToastMessage } from '../../assets/components/Toast';
import './jsdom';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAVED = 'Toutes les modifications sont enregistrées.';

function stay(): void {
    // Le message reste : le test ne le ferme pas.
}

const UNDO = { label: 'Annuler', title: 'Annuler (Ctrl+Z)', keyShortcuts: 'Control+Z', onAction: stay };

/** Un bouton du message, par son nom. */
function button(region: Element, name: string): HTMLButtonElement {
    const found = [...region.querySelectorAll('button')].find(
        (candidate) => (candidate.getAttribute('aria-label') ?? candidate.textContent) === name,
    );
    if (found === undefined) {
        throw new Error(`Aucun bouton « ${name} ».`);
    }

    return found;
}

/**
 * Le message à l'écran, sa région, et de quoi en montrer un autre, avec ce que l'écran
 * donne pour rendre le curseur.
 */
function mount(first: ToastMessage): {
    region: Element;
    show: (message: ToastMessage | null, returnFocus?: () => void) => void;
} {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const show = (message: ToastMessage | null, returnFocus?: () => void) => {
        act(() => {
            root.render(
                <Toast
                    message={message}
                    duration={8000}
                    onDismiss={stay}
                    {...(returnFocus === undefined ? {} : { returnFocus })}
                />,
            );
        });
    };
    show(first);
    const region = container.querySelector('[role="status"]');
    if (region === null) {
        throw new Error('Aucune région rendue.');
    }

    return { region, show };
}

/** Ce qui entre dans la région : ce qu'un lecteur d'écran annonce. */
function entering(region: Element): () => (string | null)[] {
    const observer = new MutationObserver(() => undefined);
    observer.observe(region, { childList: true, subtree: true, characterData: true });

    return () => observer.takeRecords().flatMap((record) => [...record.addedNodes].map((node) => node.textContent));
}

describe('Toast', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('fait entrer de nouveau dans sa région un message qui revient au mot près', () => {
        // Given : le message est à l'écran.
        const { region, show } = mount({ key: 1, content: SAVED });
        const entered = entering(region);

        // When : le même texte revient, sous une nouvelle clé.
        show({ key: 2, content: SAVED });

        // Then : il y entre de nouveau, et le lecteur d'écran le redit.
        expect(entered()).toEqual([SAVED]);
    });

    it('pose sur la croix du nouveau message le curseur resté sur un « Annuler » qui disparaît', () => {
        // Given : le curseur est sur « Annuler ».
        const { region, show } = mount({ key: 1, content: 'SHOP-519 effacé', action: UNDO });
        act(() => {
            button(region, 'Annuler').focus();
        });

        // When : un message sans « Annuler » prend sa place.
        show({ key: 2, content: SAVED });

        // Then : le curseur est sur sa croix.
        expect(document.activeElement).toBe(button(region, 'Fermer le message'));
    });

    it('laisse le curseur posé hors du message quand un autre message prend sa place', () => {
        // Given : le curseur est sur un bouton de la page, hors du message.
        const { show } = mount({ key: 1, content: 'SHOP-519 effacé', action: UNDO });
        const elsewhere = document.createElement('button');
        document.body.append(elsewhere);
        act(() => {
            elsewhere.focus();
        });

        // When : un message sans « Annuler » prend sa place.
        show({ key: 2, content: SAVED });

        // Then : le curseur n'a pas bougé.
        expect(document.activeElement).toBe(elsewhere);
    });

    it('rend le curseur resté sur « Annuler » là où le message le rend, quand il part sans successeur', () => {
        // Given : le curseur est sur « Annuler », et le message le rend en partant à un bouton de la page.
        const elsewhere = document.createElement('button');
        document.body.append(elsewhere);
        const { region, show } = mount({
            key: 1,
            content: 'SHOP-519 effacé',
            action: UNDO,
            returnFocus: () => {
                elsewhere.focus();
            },
        });
        act(() => {
            button(region, 'Annuler').focus();
        });

        // When : le message part sans qu'un autre prenne sa place, comme après Ctrl+Z.
        show(null);

        // Then : le curseur est sur ce bouton.
        expect(document.activeElement).toBe(elsewhere);
    });

    it('rend le curseur là où le rend le message où il est entré, quand un autre a pris sa place entre-temps', () => {
        // Given : le curseur est entré dans un message qui le rend, en partant, à un bouton de la page.
        const origin = document.createElement('button');
        const other = document.createElement('button');
        document.body.append(origin, other);
        const { region, show } = mount({
            key: 1,
            content: 'SHOP-482 retiré des favoris',
            action: UNDO,
            returnFocus: () => {
                origin.focus();
            },
        });
        act(() => {
            button(region, 'Annuler').focus();
        });

        // When : un message qui rendrait le curseur ailleurs prend sa place, puis part à son tour.
        show({
            key: 2,
            content: SAVED,
            returnFocus: () => {
                other.focus();
            },
        });
        show(null);

        // Then : le curseur est revenu là d'où il était entré.
        expect(document.activeElement).toBe(origin);
    });

    it("rend le curseur là où l'écran le rend au moment où le message part, pas quand le curseur y est entré", () => {
        // Given : le curseur est sur « Annuler » d'un message qui laisse l'écran le rendre.
        const before = document.createElement('button');
        const now = document.createElement('button');
        document.body.append(before, now);
        const shown: ToastMessage = { key: 1, content: 'SHOP-519 effacé', action: UNDO };
        const { region, show } = mount(shown);
        show(shown, () => {
            before.focus();
        });
        act(() => {
            button(region, 'Annuler').focus();
        });

        // When : l'écran change l'endroit où il le rend, comme une journée qui se ferme, puis le message part.
        show(shown, () => {
            now.focus();
        });
        show(null, () => {
            now.focus();
        });

        // Then : le curseur est là où l'écran le rend désormais.
        expect(document.activeElement).toBe(now);
    });

    it("oublie le message d'où venait le curseur une fois qu'il en est sorti", () => {
        // Given : le curseur est entré dans un message, puis en est sorti.
        const first = document.createElement('button');
        const second = document.createElement('button');
        const elsewhere = document.createElement('button');
        document.body.append(first, second, elsewhere);
        const { region, show } = mount({
            key: 1,
            content: 'SHOP-519 effacé',
            action: UNDO,
            returnFocus: () => {
                first.focus();
            },
        });
        act(() => {
            button(region, 'Annuler').focus();
        });
        act(() => {
            elsewhere.focus();
        });

        // When : il entre dans le message suivant, qui part à son tour.
        show({
            key: 2,
            content: SAVED,
            returnFocus: () => {
                second.focus();
            },
        });
        act(() => {
            button(region, 'Fermer le message').focus();
        });
        show(null);

        // Then : le curseur va là où le rend ce message-là.
        expect(document.activeElement).toBe(second);
    });
});
