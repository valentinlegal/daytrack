// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import type { JiraConnection } from '../../../assets/jira/jiraApi';
import '../jsdom';
import { button, buttons, click, description, field, focus, REFUSED, settle, STORED, type } from './jiraForm';
import { SettingsPage } from './settingsPage';

// React vérifie que ses rendus de test passent par act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * La section Jira des réglages, montée dans sa page : ce qu'elle fait quand Jira tarde,
 * refuse, ou répond pendant qu'on tape, et ce qui retient sur la page. Échap, « Retour à
 * la journée », le logo et la flèche du navigateur passent tous par le même départ.
 */

const CONNECTED_LINE = `Connecté à Jira en tant que ${STORED.account}.`;
const TOKEN_REFUSED = { field: 'token', message: REFUSED };
const LEAVE = 'Enregistrez ou annulez vos modifications de Jira.';

let page: SettingsPage | null = null;

/** La page Réglages, sur une connexion enregistrée dont Jira n'a encore rien dit. */
async function open(stored: JiraConnection = STORED): Promise<SettingsPage> {
    page = new SettingsPage(stored);
    await page.open();

    return page;
}

afterEach(() => {
    page?.close();
    page = null;
});

/**
 * Les façons de quitter la page, qui passent toutes par le même départ. Le logo, lui,
 * recharge la page : jsdom ne le voit pas partir, seulement ce qui le retient — le
 * message, le curseur — et son lien, que le navigateur ne suit pas.
 */
const LEAVINGS: readonly (readonly [string, (page: SettingsPage) => Promise<void>])[] = [
    ['Échap', (on) => on.escape()],
    ['« Retour à la journée »', (on) => on.follow(on.back)],
    ['le logo', (on) => on.follow(on.logo)],
    ['la flèche du navigateur', (on) => on.arrow()],
];

/** Celles dont le départ se voit ici. */
const SEEN_LEAVINGS = LEAVINGS.filter(([gesture]) => gesture !== 'le logo');

describe('la section Jira, pendant que Jira vérifie le jeton enregistré', () => {
    it('montre la connexion sans attendre, garde ce qu’on tape quand il répond, et ne dit le compte qu’une fois revenu à l’enregistré', async () => {
        // Given
        const on = await open();
        expect(field('Adresse de Jira').value).toBe(STORED.site);
        expect(on.statusLine()).toBe('');
        type(field('Adresse e-mail'), 'autre@daytrack.test');

        // When
        await on.verified();

        // Then
        expect(field('Adresse e-mail').value).toBe('autre@daytrack.test');
        expect(on.save.getAttribute('aria-disabled')).toBeNull();
        expect(on.statusLine()).toBe('');
        type(field('Adresse e-mail'), STORED.email);
        expect(on.statusLine()).toBe(CONNECTED_LINE);
    });

    it('laisse vide un jeton qu’on vient de vider : un collage ne s’ajouterait pas aux points', async () => {
        // Given
        const on = await open();
        on.paste('');

        // When
        await on.verified();

        // Then
        expect(on.token.value).toBe('');
        expect(on.statusLine()).toBe(CONNECTED_LINE);
    });

    it('ne dit plus rien de l’ancien jeton, refusé après qu’un nouveau a été enregistré, ni ici ni au bandeau', async () => {
        // Given
        const on = await open();
        on.paste('nouveau-jeton');
        await click(on.save);
        await on.jira.accept('Camille Martin');

        // When
        await on.verified({ status: 'refused', account: null, missingScopes: [] });

        // Then
        expect(on.statusLine()).toBe('Connecté à Jira en tant que Camille Martin.');
        expect(on.token.getAttribute('aria-invalid')).toBeNull();
        expect(on.checks).toEqual([]);
    });
});

describe('le champ du jeton', () => {
    it('vidé, reprend ses points en partant sans rien enregistrer, et se sélectionne en entier au retour', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('debut-de-jeton');
        expect(on.save.getAttribute('aria-disabled')).toBeNull();
        on.paste('');
        expect(on.save.getAttribute('aria-disabled')).toBe('true');

        // When
        focus(field('Adresse e-mail'));

        // Then
        expect(on.token.value).toHaveLength(16);
        expect(on.statusLine()).toBe(CONNECTED_LINE);
        expect(on.save.getAttribute('aria-disabled')).toBe('true');
        expect(on.jira.sent).toEqual([]);
        focus(on.token);
        expect([on.token.selectionStart, on.token.selectionEnd]).toEqual([0, 16]);
    });

    it('redit le refus du jeton enregistré quand on revient à lui', async () => {
        // Given
        const refusal =
            'Jira refuse le jeton enregistré, il a sans doute expiré. Créez-en un nouveau, puis collez-le ici.';
        const on = await open({ ...STORED, refusal: 'refused' });
        expect(description(on.token)).toBe(refusal);
        on.paste('nouveau-jeton');
        expect(on.token.getAttribute('aria-invalid')).toBeNull();

        // When
        on.paste('');
        focus(field('Adresse e-mail'));

        // Then
        expect(description(on.token)).toBe(refusal);
        expect(on.token.value).toHaveLength(16);
    });
});

describe('un enregistrement pendant qu’on tape', () => {
    it('laisse modifier les champs, garde ce qu’on y tape une fois enregistré, et ne dit le compte qu’une fois revenu à l’enregistré', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('nouveau-jeton');
        await click(on.save);

        // When
        type(field('Adresse e-mail'), 'autre@daytrack.test');
        const readOnly = field('Adresse e-mail').readOnly;
        await on.jira.accept();

        // Then
        expect(readOnly).toBe(false);
        expect(field('Adresse e-mail').value).toBe('autre@daytrack.test');
        expect(on.token.value).toBe('0'.repeat(16));
        expect(on.save.getAttribute('aria-disabled')).toBeNull();
        expect(on.statusLine()).toBe('');
        type(field('Adresse e-mail'), STORED.email);
        expect(on.statusLine()).toBe(CONNECTED_LINE);
        expect(on.save.getAttribute('aria-disabled')).toBe('true');
    });

    it('dit le compte quand on est revenu, pendant l’attente, à ce qui partait', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('nouveau-jeton');
        await click(on.save);
        type(field('Adresse e-mail'), 'autre@daytrack.test');
        type(field('Adresse e-mail'), STORED.email);

        // When
        await on.jira.accept();

        // Then
        expect(on.statusLine()).toBe(CONNECTED_LINE);
        expect(on.save.getAttribute('aria-disabled')).toBe('true');
        expect(on.token.value).toBe('0'.repeat(16));
    });

    it('montre l’adresse que le serveur a gardée quand on n’y a pas touché pendant l’attente', async () => {
        // Given
        const on = await open();
        await on.verified();
        type(field('Adresse de Jira'), 'exemple.atlassian.net/browse/SHOP-482');
        await click(on.save);

        // When
        await on.jira.accept(STORED.account, { site: 'https://exemple.atlassian.net' });

        // Then
        expect(field('Adresse de Jira').value).toBe('https://exemple.atlassian.net');
        expect(on.statusLine()).toBe(CONNECTED_LINE);
        expect(on.save.getAttribute('aria-disabled')).toBe('true');
    });

    it('garde vide le jeton qu’on a vidé pendant l’attente : un collage ne s’ajouterait pas aux points', async () => {
        // Given
        const on = await open();
        await on.verified();
        type(field('Adresse de Jira'), 'https://exemple.atlassian.net');
        await click(on.save);
        type(on.token, '');

        // When
        await on.jira.accept();

        // Then
        expect(on.token.value).toBe('');
        expect(document.activeElement).toBe(on.token);
    });

    it('dit le refus quand le jeton vidé a seulement repris ses points pendant l’attente', async () => {
        // Given
        const on = await open();
        await on.verified();
        type(field('Adresse de Jira'), 'https://exemple.atlassian.net');
        type(on.token, '');
        await act(async () => {
            on.token.form?.requestSubmit();
            await settle();
        });
        focus(field('Adresse e-mail'));

        // When
        await on.jira.refuse({ field: 'site', message: 'Jira ne répond pas à cette adresse.' });

        // Then
        expect(field('Adresse de Jira').getAttribute('aria-invalid')).toBe('true');
    });

    it('ne dit pas un refus arrivé après qu’on a retapé, et laisse le curseur où l’on tape', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('jeton-expire');
        await click(on.save);
        const email = field('Adresse e-mail');
        type(email, 'autre@daytrack.test');

        // When
        await on.jira.refuse(TOKEN_REFUSED);

        // Then
        expect(on.token.getAttribute('aria-invalid')).toBeNull();
        expect(document.activeElement).toBe(email);
        expect(on.save.getAttribute('aria-disabled')).toBeNull();
    });
});

describe('un enregistrement refusé', () => {
    it('garde l’ancienne connexion, dit le refus sous le jeton et y pose le curseur', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('jeton-expire');

        // When
        await click(on.save);
        await on.jira.refuse(TOKEN_REFUSED);

        // Then
        expect(description(on.token)).toBe(REFUSED);
        expect(document.activeElement).toBe(on.token);
        expect(on.token.value).toBe('jeton-expire');
        expect(on.statusLine()).toBe('');
    });

    it('ramène la ligne d’état et efface le refus quand on retape l’adresse enregistrée', async () => {
        // Given
        const on = await open();
        await on.verified();
        type(field('Adresse de Jira'), 'pas-une-adresse');
        await click(on.save);
        await on.jira.refuse({ field: 'site', message: 'Jira ne répond pas à cette adresse.' });
        expect(on.statusLine()).toBe('');
        expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(1);

        // When
        type(field('Adresse de Jira'), STORED.site);

        // Then
        expect(on.statusLine()).toBe(CONNECTED_LINE);
        expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
        expect(on.save.getAttribute('aria-disabled')).toBe('true');
    });

    it('garde le message de la page qu’on quittait, et « Annuler » reprend tout', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('jeton-expire');
        await on.escape();
        expect(on.leaveMessage()).toBe(LEAVE);

        // When
        await click(on.save);
        await on.jira.refuse(TOKEN_REFUSED);

        // Then
        expect(description(on.token)).toBe(REFUSED);
        expect(on.leaveMessage()).toBe(LEAVE);
        await click(button('Annuler'));
        expect(on.token.getAttribute('aria-invalid')).toBeNull();
        expect(on.statusLine()).toBe(CONNECTED_LINE);
        expect(on.token.value).toHaveLength(16);
    });

    for (const [gesture, leave] of LEAVINGS) {
        it(`pendant qu’on part par ${gesture} : la page reste, le refus sous le jeton, le curseur dessus`, async () => {
            // Given
            const on = await open();
            await on.verified();
            on.paste('jeton-expire');
            await click(on.save);

            // When
            await leave(on);
            await on.jira.refuse(TOKEN_REFUSED);

            // Then
            expect(on.departures).toBe(0);
            expect(description(on.token)).toBe(REFUSED);
            expect(document.activeElement).toBe(on.token);
            expect(on.token.value).toBe('jeton-expire');
            expect(on.leaveMessage()).toBe(LEAVE);
            expect(buttons()).toContain('Annuler');
        });
    }
});

describe('la section modifiée, qu’on veut quitter', () => {
    for (const [gesture, leave] of LEAVINGS) {
        it(`retient sur la page par ${gesture}, garde le jeton collé, et le dit sur « Enregistrer »`, async () => {
            // Given
            const on = await open();
            await on.verified();
            on.paste('nouveau-jeton');
            expect(buttons()).not.toContain('Annuler');

            // When
            await leave(on);

            // Then
            expect(on.departures).toBe(0);
            expect(on.leaveMessage()).toBe(LEAVE);
            expect(on.token.value).toBe('nouveau-jeton');
            expect(document.activeElement).toBe(on.save);
            expect(description(on.save)).toBe(LEAVE);
            expect(on.statusLine()).toBe(CONNECTED_LINE);
        });
    }

    it('garde le message tant qu’on modifie, le retire revenue à l’enregistré, et ne le redit qu’en quittant', async () => {
        // Given
        const on = await open();
        await on.verified();
        const email = field('Adresse e-mail');
        type(email, 'autre@daytrack.test');
        await on.escape();

        // When
        type(email, 'encore-autre@daytrack.test');
        const whileModified = on.leaveMessage();
        type(email, STORED.email);
        const backToSaved = on.leaveMessage();
        type(email, 'autre@daytrack.test');

        // Then
        expect(whileModified).toBe(LEAVE);
        expect(backToSaved).toBe('');
        expect(on.leaveMessage()).toBe('');
        expect(buttons()).not.toContain('Annuler');
        await on.escape();
        expect(document.activeElement).toBe(on.save);
        focus(email);
        await on.escape();
        expect(document.activeElement).toBe(on.save);
    });

    it('retire le message d’un jeton vidé, qui ne change plus rien, et la page se quitte', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('nouveau-jeton');
        await on.escape();
        expect(on.leaveMessage()).toBe(LEAVE);

        // When
        on.paste('');

        // Then
        expect(on.leaveMessage()).toBe('');
        await on.escape();
        expect(on.departures).toBe(1);
    });

    it('retire le message une fois enregistrée, le curseur sur « Enregistrer », sans quitter la page', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('nouveau-jeton');
        await on.escape();

        // When
        await click(on.save);
        await on.jira.accept();

        // Then
        expect(on.leaveMessage()).toBe('');
        expect(buttons()).not.toContain('Annuler');
        expect(on.save.getAttribute('aria-disabled')).toBe('true');
        expect(document.activeElement).toBe(on.save);
        expect(on.departures).toBe(0);
    });

    it('avec un objectif refusé, retient par les deux, le curseur sur Jira, puis sur l’objectif', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('nouveau-jeton');
        const objective = document.querySelector<HTMLInputElement>('input[aria-label="Objectif du lundi"]');
        if (objective === null) {
            throw new Error('La page n’a pas de champ pour l’objectif du lundi.');
        }
        type(objective, '8h10');

        // When
        await on.escape();

        // Then
        expect(on.leaveMessage()).toBe(LEAVE);
        expect(objective.getAttribute('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(on.save);
        await click(button('Annuler'));
        await on.escape();
        expect(document.activeElement).toBe(objective);
        expect(on.departures).toBe(0);
    });
});

describe('un enregistrement en route quand on part', () => {
    it('retient la page quand on a retapé l’ancienne adresse pendant que Jira acceptait la nouvelle', async () => {
        // Given
        const on = await open();
        await on.verified();
        type(field('Adresse de Jira'), 'https://exemple.atlassian.net');
        await click(on.save);
        type(field('Adresse de Jira'), STORED.site);

        // When
        await on.escape();
        await on.jira.accept();

        // Then
        expect(on.departures).toBe(0);
        expect(on.leaveMessage()).toBe(LEAVE);
        expect(document.activeElement).toBe(on.save);
    });

    it('met le curseur sur « Enregistrer » quand le refus, arrivé après qu’on a retapé, ne s’est pas dit', async () => {
        // Given
        const on = await open();
        await on.verified();
        on.paste('jeton-expire');
        await click(on.save);
        type(field('Adresse e-mail'), 'autre@daytrack.test');

        // When
        await on.escape();
        await on.jira.refuse(TOKEN_REFUSED);

        // Then
        expect(on.departures).toBe(0);
        expect(on.token.getAttribute('aria-invalid')).toBeNull();
        expect(document.activeElement).toBe(on.save);
    });

    for (const [gesture, leave] of SEEN_LEAVINGS) {
        it(`attend que Jira l’accepte avant de partir par ${gesture}, puis ne demande rien`, async () => {
            // Given
            const on = await open();
            await on.verified();
            type(field('Adresse de Jira'), 'https://exemple.atlassian.net');
            await click(on.save);

            // When
            await leave(on);
            const waiting = on.back.getAttribute('aria-busy');
            const leftEarly = on.departures;
            await on.jira.accept();

            // Then
            expect(waiting).toBe('true');
            expect(leftEarly).toBe(0);
            expect(on.departures).toBe(1);
            expect(on.askedOnDeparture).toEqual([false]);
        });
    }

    it('attend aussi que Jira réponde avant de partir par le logo', async () => {
        // Given
        const on = await open();
        await on.verified();
        type(field('Adresse de Jira'), 'https://exemple.atlassian.net');
        await click(on.save);

        // When
        await on.follow(on.logo);

        // Then
        expect(on.back.getAttribute('aria-busy')).toBe('true');
        expect(on.departures).toBe(0);
    });
});
