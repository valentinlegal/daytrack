// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WelcomeScreen } from '../../../assets/jira/WelcomeScreen';
import '../jsdom';
import { button, click, description, field, HeldJira, REFUSED, settle, STORED, type } from './jiraForm';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * La bienvenue, tant que Jira n'est pas relié : un refus se dit sous son champ, le curseur
 * y va, rien de ce qui a été tapé ne se perd, et « Commencer » ne relie qu'une fois.
 */

describe('la bienvenue', () => {
    let root: Root;
    let jira: HeldJira;
    let linked: number;

    beforeEach(() => {
        jira = new HeldJira(null);
        linked = 0;
        const container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        act(() => {
            root.render(
                <WelcomeScreen
                    api={jira}
                    onLinked={() => {
                        linked += 1;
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

    function fill(token: string): void {
        type(field('Adresse de Jira'), STORED.site);
        type(field('Adresse e-mail'), STORED.email);
        type(field("Jeton d'API"), token);
    }

    it('laisse modifier les champs et fait attendre « Commencer » le temps que Jira réponde à l’essai', async () => {
        // Given
        fill('jeton-de-developpement');
        const labels = ['Adresse de Jira', 'Adresse e-mail', "Jeton d'API"];

        // When
        await click(button('Tester la connexion'));

        // Then
        expect(button('Tester la connexion').getAttribute('aria-busy')).toBe('true');
        expect(button('Commencer').getAttribute('aria-disabled')).toBe('true');
        expect(labels.map((label) => field(label).readOnly)).toEqual([false, false, false]);
        await jira.acceptTest();
        expect(button('Tester la connexion').getAttribute('aria-busy')).toBeNull();
        expect(button('Commencer').getAttribute('aria-disabled')).toBeNull();
    });

    it('ne dit pas le compte d’un essai quand on a retapé pendant qu’il attendait Jira', async () => {
        // Given
        fill('jeton-de-developpement');
        await click(button('Tester la connexion'));
        type(field('Adresse e-mail'), 'autre@daytrack.test');

        // When
        await jira.acceptTest();

        // Then
        expect(document.body.textContent).not.toContain('Connecté à Jira');
        expect(field('Adresse e-mail').value).toBe('autre@daytrack.test');
    });

    it('ne dit pas le refus d’un essai quand on a retapé pendant qu’il attendait Jira, et laisse le curseur où l’on tape', async () => {
        // Given
        fill('jeton-expire');
        await click(button('Tester la connexion'));
        const email = field('Adresse e-mail');
        type(email, 'autre@daytrack.test');

        // When
        await jira.refuseTest({ field: 'token', message: REFUSED });

        // Then
        expect(field("Jeton d'API").getAttribute('aria-invalid')).toBeNull();
        expect(document.activeElement).toBe(email);
    });

    it('dit que le test n’a pas abouti quand le serveur ne répond pas', async () => {
        // Given
        fill('jeton-de-developpement');
        await click(button('Tester la connexion'));

        // When
        await jira.failTest();

        // Then
        expect(document.querySelector('[role="alert"]')?.textContent).toBe("Le test n'a pas abouti. Réessayez.");
    });

    it('dit que l’enregistrement n’a pas abouti quand « Commencer » reste sans réponse', async () => {
        // Given
        fill('jeton-de-developpement');
        await click(button('Commencer'));

        // When
        await jira.failLink();

        // Then
        expect(document.querySelector('[role="alert"]')?.textContent).toBe(
            "L'enregistrement n'a pas abouti. Réessayez.",
        );
        expect(linked).toBe(0);
    });

    it('dit le refus sous son champ, y pose le curseur, garde la saisie, et l’efface quand on retape', async () => {
        // Given
        fill('jeton-expire');
        const token = field("Jeton d'API");

        // When
        await click(button('Tester la connexion'));
        await jira.refuseTest({ field: 'token', message: REFUSED });

        // Then
        expect(description(token)).toBe(REFUSED);
        expect(document.activeElement).toBe(token);
        expect(token.value).toBe('jeton-expire');
        expect(field('Adresse e-mail').value).toBe(STORED.email);
        type(token, 'jeton-expir');
        expect(token.getAttribute('aria-invalid')).toBeNull();
    });

    it('demande chaque champ laissé vide sous lui, le curseur sur le premier de l’écran', async () => {
        // When : le serveur nomme les champs dans un autre ordre que l'écran.
        await click(button('Commencer'));
        await jira.refuse(
            { field: 'email', message: 'Indiquez votre adresse e-mail.' },
            { field: 'site', message: "Indiquez l'adresse de Jira." },
        );

        // Then
        expect(description(field('Adresse de Jira'))).toBe("Indiquez l'adresse de Jira.");
        expect(description(field('Adresse e-mail'))).toBe('Indiquez votre adresse e-mail.');
        expect(document.activeElement).toBe(field('Adresse de Jira'));
        expect(linked).toBe(0);
    });

    it('ne relie qu’une fois : un double clic et une Entrée sur « Commencer » attendent le premier', async () => {
        // Given
        fill('jeton-de-developpement');
        const start = button('Commencer');

        // When
        await click(start);
        await click(start);
        await act(async () => {
            start.form?.requestSubmit();
            await settle();
        });
        await jira.accept();

        // Then
        expect(jira.sent).toEqual([{ site: STORED.site, email: STORED.email, token: 'jeton-de-developpement' }]);
        expect(linked).toBe(1);
    });

    it('n’ouvre pas la boîte « Enregistrer la page » sur Ctrl+S ni ⌘S, et n’essaie rien', async () => {
        // Given
        fill('jeton-de-developpement');
        const presses = [{ ctrlKey: true }, { metaKey: true }].map(
            (modifier) => new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true, ...modifier }),
        );

        // When
        await act(async () => {
            for (const press of presses) {
                field("Jeton d'API").dispatchEvent(press);
            }
            await settle();
        });

        // Then
        expect(presses.map((press) => press.defaultPrevented)).toEqual([true, true]);
        expect(jira.sent).toEqual([]);
        expect(linked).toBe(0);
    });
});
