// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TokenHelp } from '../../../assets/jira/TokenHelp';
import '../jsdom';
import { button } from './jiraForm';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * L'aide du jeton : un clic copie le nom d'un périmètre, « Copié » le dit deux secondes
 * après chaque copie, et un refus du navigateur se dit sous les périmètres.
 */
describe('l’aide du jeton', () => {
    let root: Root;
    let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

    beforeEach(() => {
        writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        const container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        act(() => {
            root.render(<TokenHelp />);
        });
        act(() => {
            button('Comment créer un jeton').click();
        });
    });

    afterEach(() => {
        act(() => {
            root.unmount();
        });
        vi.useRealTimers();
    });

    /** Un clic sur le bouton d'un périmètre, et la réponse du presse-papier. */
    async function copy(scope: string): Promise<void> {
        const scopeButton = document.querySelector<HTMLButtonElement>(`button[aria-label="Copier ${scope}"]`);
        await act(async () => {
            scopeButton?.click();
            await Promise.resolve();
        });
    }

    function copiedSaid(): boolean {
        return document.body.textContent.includes('write:jira-work copié');
    }

    it('garde « Copié » deux secondes après la dernière copie d’un même périmètre', async () => {
        // Given : un périmètre copié, puis recopié une seconde et demie plus tard.
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        await copy('write:jira-work');
        await act(() => vi.advanceTimersByTimeAsync(1500));
        await copy('write:jira-work');

        // When : une seconde de plus passe.
        await act(() => vi.advanceTimersByTimeAsync(1000));

        // Then : « Copié » reste, puis s'efface deux secondes après la seconde copie.
        expect(copiedSaid()).toBe(true);
        await act(() => vi.advanceTimersByTimeAsync(1000));
        expect(copiedSaid()).toBe(false);
    });

    it('dit que le périmètre n’a pas pu être copié quand le navigateur refuse', async () => {
        // Given
        writeText.mockRejectedValue(new DOMException('Refusé', 'NotAllowedError'));

        // When
        await copy('write:jira-work');

        // Then
        expect(writeText).toHaveBeenCalledWith('write:jira-work');
        expect(document.body.textContent).toContain('Copie impossible\u{a0}: tapez ce périmètre à la main.');
        expect(copiedSaid()).toBe(false);
    });
});
