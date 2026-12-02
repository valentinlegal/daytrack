import { describe, expect, it } from 'vitest';

import { waitingKey } from '../../../assets/day/waitingKey';

type Modifier = 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing';

const key = (name: string, modifiers: Partial<Record<Modifier, boolean>> = {}) => ({
    key: name,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    isComposing: false,
    ...modifiers,
});

/**
 * Une touche tapée sur la grille pendant qu'une fenêtre demandée attend de s'ouvrir, quelle que
 * soit l'attente : la journée qui s'ouvre, ou la fenêtre d'avant qui s'enregistre.
 */
describe('une touche pendant qu’une fenêtre attend de s’ouvrir', () => {
    it('demandée par une lettre : un caractère s’écrit à la suite du ticket, comme dans le champ', () => {
        expect(waitingKey(key('5'), 'SHOP-')).toEqual({ kind: 'write', ticket: 'SHOP-5' });
        expect(waitingKey(key('p', { shiftKey: true }), 'SHO')).toEqual({ kind: 'write', ticket: 'SHOP' });
        expect(waitingKey(key(' '), 'SHOP')).toEqual({ kind: 'write', ticket: 'SHOP' });
    });

    it('demandée par une lettre : Retour arrière efface le dernier caractère, jusqu’au champ vide', () => {
        expect(waitingKey(key('Backspace'), 'SHOP-5190')).toEqual({ kind: 'write', ticket: 'SHOP-519' });
        expect(waitingKey(key('Backspace'), '')).toEqual({ kind: 'write', ticket: '' });
    });

    it('demandée autrement — Entrée, un double-clic — : une lettre et Retour arrière sont retenus', () => {
        expect(waitingKey(key('S'), null)).toEqual({ kind: 'hold' });
        expect(waitingKey(key('Backspace'), null)).toEqual({ kind: 'hold' });
    });

    it('Échap y renonce', () => {
        expect(waitingKey(key('Escape'), 'SHOP')).toEqual({ kind: 'forget' });
        expect(waitingKey(key('Escape'), null)).toEqual({ kind: 'forget' });
    });

    it('retient ce qui agirait derrière elle : Entrée, Suppr, les flèches, les raccourcis de la grille', () => {
        const held = [
            key('Enter'),
            key('Delete'),
            key('ArrowDown'),
            key('ContextMenu'),
            key('F2'),
            key('F10', { shiftKey: true }),
            key('v', { ctrlKey: true }),
            key('x', { metaKey: true }),
        ];
        for (const event of held) {
            expect(waitingKey(event, 'SHOP'), event.key).toEqual({ kind: 'hold' });
        }
    });

    it('laisse au navigateur Tab, les autres touches de fonction et ses raccourcis, sans rien écrire', () => {
        const passed = [
            key('Tab'),
            key('F5'),
            key('r', { ctrlKey: true }),
            key('z', { metaKey: true }),
            key('Delete', { ctrlKey: true }),
            // Ce qu'Option ou AltGr ajoutent à une lettre n'est pas un ticket.
            key('@', { altKey: true, ctrlKey: true }),
        ];
        for (const event of passed) {
            expect(waitingKey(event, 'SHOP'), event.key).toEqual({ kind: 'pass' });
        }
    });

    it('une touche morte en cours de composition n’écrit rien et ne retient rien, Échap compris', () => {
        for (const name of ['e', 'Enter', 'Escape', 'Backspace']) {
            expect(waitingKey(key(name, { isComposing: true }), 'SHOP'), name).toEqual({ kind: 'pass' });
        }
    });
});
