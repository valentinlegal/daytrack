import type { Page } from '@playwright/test';

import { clearDay, daysFrom, freezeTime, writeDay } from './day';
import { doubleClickSlot, expectGridMatchesBase, NEAR_LEFT, savedDay, ticketWindow } from './editing';
import { expect, expectAccessible, test } from './fixtures';
import { connectedLine, connection, JIRA_ACCOUNT, JIRA_TICKETS } from './jira';

/**
 * Jira relié depuis l'application : la bienvenue, les réglages, le bandeau du jeton
 * refusé, et ce que la fenêtre de ticket apprend de Jira, chaque geste dans le cas
 * normal. Leurs cas limites — un refus, Jira qui tarde ou répond pendant qu'on tape, la
 * page qu'on quitte — se prouvent sans navigateur, dans tests/front/jira/.
 *
 * L'état de la connexion est servi à la page (tests/e2e/jira.ts) : les parcours
 * tournent en même temps, et aucun ne relie pour de bon l'application de
 * développement. Tester une connexion, ou en voir une refusée, part vers le vrai
 * serveur et le Jira simulé, qui ne gardent rien.
 */

/**
 * Le jour d'un parcours : `index` jours après le lundi 4 mars 2024, que les autres
 * parcours ne prennent pas. Un samedi ou un dimanche est fermé à la saisie : un parcours
 * qui y saisit prend un jour de semaine.
 */
const day = daysFrom('2024-03-04');

const EXPORT = JIRA_TICKETS['SHOP-482'];
const FILTRE = JIRA_TICKETS['SHOP-498'];

/** Ce que dit la section Jira modifiée quand on veut quitter la page. */
const LEAVE_MESSAGE = 'Enregistrez ou annulez vos modifications de Jira.';

/** Un jeton collé par-dessus les seize points. */
async function pasteToken(page: Page, token: string): Promise<void> {
    await page.getByLabel("Jeton d'API").focus();
    await page.keyboard.type(token);
}

async function fillConnection(page: Page, site: string, email: string, token: string): Promise<void> {
    await page.getByLabel('Adresse de Jira').fill(site);
    await page.getByLabel('Adresse e-mail').fill(email);
    await page.getByLabel("Jeton d'API").fill(token);
}

test.describe('la bienvenue', () => {
    test.use({ jira: { state: 'unlinked' } });

    test('tient lieu de journée tant que Jira n’est pas relié, l’aide repliée', async ({ page }) => {
        await page.goto(`/${day(0)}`);

        await expect(page.getByRole('heading', { name: 'Bienvenue dans DayTrack' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Grille de la journée' })).toHaveCount(0);
        // L'adresse ne dit pas un jour qu'on ne voit pas.
        await expect(page).toHaveURL(/\/bienvenue$/);
        await expect(page.getByLabel('Adresse de Jira')).toHaveAttribute(
            'placeholder',
            'https://exemple.atlassian.net',
        );
        const help = page.getByRole('button', { name: 'Comment créer un jeton' });
        await expect(help).toHaveAttribute('aria-expanded', 'false');
        await expect(page.getByText('Cochez ces trois périmètres.')).toHaveCount(0);
        await expectAccessible(page);

        await help.click();
        await expect(help).toHaveAttribute('aria-expanded', 'true');
        await expect(
            page.getByRole('link', { name: "la page des jetons d'API, dans un nouvel onglet" }),
        ).toHaveAttribute('href', 'https://id.atlassian.com/manage-profile/security/api-tokens');
        await expect(page.getByRole('link', { name: 'Son aide, dans un nouvel onglet' })).toHaveAttribute(
            'target',
            '_blank',
        );
        await expectAccessible(page);

        // Survolé, un lien de l'aide, comme « Comment créer un jeton », souligne de la
        // couleur de son texte.
        await page.mouse.move(0, 0);
        for (const link of [
            help,
            page.getByRole('link', { name: "la page des jetons d'API, dans un nouvel onglet" }),
        ]) {
            const underlined = () =>
                link.evaluate((node) => {
                    const style = getComputedStyle(node);

                    return style.textDecorationColor === style.color;
                });
            // Le pointeur vient de partir : la couleur du soulignement finit sa transition.
            await expect.poll(underlined).toBe(false);
            await link.hover();
            await expect.poll(underlined).toBe(true);
            await page.mouse.move(0, 0);
        }
    });

    test('teste la connexion sans rien garder, et l’oublie dès qu’on retape', async ({ page }) => {
        await page.goto(`/${day(1)}`);
        await fillConnection(page, JIRA_ACCOUNT.site, JIRA_ACCOUNT.email, JIRA_ACCOUNT.token);

        await page.getByRole('button', { name: 'Tester la connexion' }).click();

        await expect(connectedLine(page)).toHaveText(`Connecté à Jira en tant que ${JIRA_ACCOUNT.name}.`);
        await expect(page.getByRole('heading', { name: 'Bienvenue dans DayTrack' })).toBeVisible();

        await page.getByLabel('Adresse e-mail').fill('autre@daytrack.test');
        await expect(page.getByText('Connecté à Jira en tant que')).toHaveCount(0);
    });

    test('commence : la connexion se garde, et la journée s’ouvre', async ({ page }) => {
        const sent: string[] = [];
        await page.route('**/api/jira', async (route) => {
            if (route.request().method() !== 'PUT') {
                await route.fallback();

                return;
            }
            sent.push(route.request().postData() ?? '');
            await route.fulfill({ json: connection({ state: 'connected' }) });
        });
        await page.goto(`/${day(5)}`);
        await fillConnection(page, JIRA_ACCOUNT.site, JIRA_ACCOUNT.email, JIRA_ACCOUNT.token);

        await page.getByRole('button', { name: 'Commencer' }).click();

        await expect(page.getByRole('region', { name: 'Grille de la journée' })).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`/${day(5)}$`));
        await expect(page.getByRole('alert')).toHaveCount(0);
        expect(sent).toEqual([
            JSON.stringify({ site: JIRA_ACCOUNT.site, email: JIRA_ACCOUNT.email, token: JIRA_ACCOUNT.token }),
        ]);
    });

    test.describe('les périmètres', () => {
        test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

        test('se copient d’un clic, et « Copié » le dit deux secondes', async ({ page }) => {
            // L'heure ne passe qu'à la main : celle qui s'écoulerait entre deux lignes compterait dans les deux secondes.
            await freezeTime(page, day(7), '10:00');
            await page.goto(`/${day(6)}`);
            await page.getByRole('button', { name: 'Comment créer un jeton' }).click();

            await page.getByRole('button', { name: 'Copier write:jira-work' }).click();

            await expect(page.getByRole('tooltip')).toHaveText('Copié');
            await expect(page.getByRole('status')).toHaveText('write:jira-work copié');
            expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('write:jira-work');

            await page.clock.runFor(2000);
            await expect(page.getByRole('tooltip')).toHaveCount(0);
        });
    });
});

test.describe('le jeton refusé', () => {
    test.use({ jira: { state: 'refused' } });

    test('ouvre les réglages sur le jeton, et y ramène au même jour', async ({ page }) => {
        const date = day(12);
        await page.goto(`/${date}`);

        await page.getByRole('button', { name: 'Mettre à jour le jeton' }).click();

        await expect(page).toHaveURL(/\/reglages$/);
        const token = page.getByLabel("Jeton d'API");
        await expect(token).toBeFocused();
        await expect(token).toHaveAccessibleDescription(
            'Jira refuse le jeton enregistré, il a sans doute expiré. Créez-en un nouveau, puis collez-le ici.',
        );
        await expect(page.getByText('Connecté à Jira en tant que')).toHaveCount(0);
        await expect(page.getByRole('alert')).toHaveCount(0);

        await page.getByRole('link', { name: 'Retour à la journée' }).click();
        await expect(page).toHaveURL(new RegExp(`/${date}$`));
        await expect(page.getByRole('region', { name: 'Grille de la journée' })).toBeVisible();
    });
});

test.describe('les réglages', () => {
    test('s’ouvrent par l’engrenage, montrent le compte, jamais le jeton, et se quittent par Échap', async ({
        page,
    }) => {
        const date = day(20);
        await page.goto(`/${date}`);

        await page.getByRole('button', { name: 'Réglages' }).click();

        await expect(page.getByRole('heading', { name: 'Réglages', level: 1 })).toBeVisible();
        await expect(connectedLine(page)).toHaveText(`Connecté à Jira en tant que ${JIRA_ACCOUNT.name}.`);
        await expect(page.getByLabel('Adresse de Jira')).toHaveValue(JIRA_ACCOUNT.site);
        await expect(page.getByLabel('Adresse e-mail')).toHaveValue(JIRA_ACCOUNT.email);
        const token = page.getByLabel("Jeton d'API");
        await expect(token).toHaveAttribute('type', 'password');
        expect(await token.inputValue()).toHaveLength(16);
        expect(await token.inputValue()).not.toBe(JIRA_ACCOUNT.token);
        const save = page.getByRole('button', { name: 'Enregistrer' });
        await expect(save).toHaveAttribute('aria-disabled', 'true');
        await expectAccessible(page);

        // Le fond des réglages couvre toute la fenêtre, même quand la page est courte.
        expect(
            await page
                .getByRole('main')
                .locator('..')
                .evaluate((node) => node.getBoundingClientRect().height),
        ).toBeGreaterThanOrEqual(page.viewportSize()?.height ?? 0);

        await page.keyboard.press('Escape');
        await expect(page).toHaveURL(new RegExp(`/${date}$`));
        await expect(page.getByRole('region', { name: 'Grille de la journée' })).toBeVisible();

        // Les flèches du navigateur y retournent et en reviennent.
        await page.goBack();
        await expect(page.getByRole('heading', { name: 'Réglages', level: 1 })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`/${date}$`));
        await expect(page.getByRole('region', { name: 'Grille de la journée' })).toBeVisible();
    });

    test('montrent le survol de « Retour à la journée », comme un bouton discret', async ({ page }) => {
        await page.goto(`/${day(23)}`);
        await page.getByRole('button', { name: 'Réglages' }).click();
        const back = page.getByRole('link', { name: 'Retour à la journée' });
        const background = () => back.evaluate((node) => getComputedStyle(node).backgroundColor);

        expect(await background()).toBe('rgba(0, 0, 0, 0)');
        await back.hover();
        // --bg-hover, du thème clair.
        await expect.poll(background).toBe('rgb(241, 242, 244)');
    });

    test('rechargés, ramènent au jour d’où l’on venait', async ({ page }) => {
        const date = day(21);
        await page.goto(`/${date}`);
        await page.getByRole('button', { name: 'Réglages' }).click();
        await expect(page).toHaveURL(/\/reglages$/);

        await page.reload();
        await page.getByRole('link', { name: 'Retour à la journée' }).click();

        await expect(page).toHaveURL(new RegExp(`/${date}$`));
    });

    test('enregistrent une connexion testée, et repartent d’elle', async ({ page }) => {
        const sent: unknown[] = [];
        await page.route('**/api/jira', async (route) => {
            if (route.request().method() !== 'PUT') {
                await route.fallback();

                return;
            }
            sent.push(route.request().postDataJSON());
            await route.fulfill({ json: { ...connection({ state: 'connected' }), account: 'Camille Martin' } });
        });
        await page.goto('/reglages');
        await expect(connectedLine(page)).toBeVisible();
        // La ligne d'état reste en place : le lecteur d'écran la lit quand elle change, et
        // chaque enregistrement réussi y entre de nouveau, même au même compte.
        const announced = await connectedLine(page).evaluate((line) => {
            const added: string[] = [];
            new MutationObserver((records) => {
                for (const record of records) {
                    added.push(...[...record.addedNodes].map((node) => node.textContent ?? ''));
                }
            }).observe(line, { childList: true, subtree: true, characterData: true });
            Object.assign(window, { announced: added });

            return line.isConnected;
        });
        expect(announced).toBe(true);
        const save = page.getByRole('button', { name: 'Enregistrer' });

        await page.getByLabel('Adresse de Jira').fill('https://exemple.atlassian.net');
        await save.click();

        await expect(connectedLine(page)).toHaveText('Connecté à Jira en tant que Camille Martin.');
        // Il repasse grisé, le focus restant dessus : « disabled » le lui ferait perdre.
        await expect(save).toHaveAttribute('aria-disabled', 'true');
        await expect(save).not.toHaveAttribute('disabled');
        await expect(save).toBeFocused();
        // Le jeton n'a pas été recollé : il ne part pas, l'enregistré sert.
        expect(sent).toEqual([{ site: 'https://exemple.atlassian.net', email: JIRA_ACCOUNT.email }]);

        // Au même compte, la ligne se redit : par Entrée, puis par Ctrl/⌘+S, qui ne dit rien d'autre.
        await page.getByLabel('Adresse de Jira').fill('https://autre.atlassian.net');
        await page.keyboard.press('Enter');
        await expect.poll(() => sent).toHaveLength(2);
        // Le champ reste modifiable pendant l'enregistrement, où Ctrl/⌘+S ne part pas une seconde
        // fois : le geste suivant attend la réponse.
        await expect(save).toHaveAttribute('aria-disabled', 'true');
        await page.getByLabel('Adresse de Jira').fill('https://exemple.atlassian.net');
        await page.keyboard.press('ControlOrMeta+s');
        await expect.poll(() => sent).toHaveLength(3);
        await expect(save).toHaveAttribute('aria-disabled', 'true');
        await expect
            .poll(() => page.evaluate(() => (window as unknown as { announced: string[] }).announced))
            .toEqual(Array<string>(3).fill('Connecté à Jira en tant que Camille Martin.'));
        await expect(page.getByText('Toutes les modifications sont enregistrées.')).toHaveCount(0);
        // La ligne d'état et le message d'une section qu'on quitte : deux régions, jamais plus.
        await expect(page.getByRole('form', { name: 'Connexion à Jira' }).getByRole('status')).toHaveCount(2);
    });

    test.describe('modifiés, qu’on quitte', () => {
        test('se défont par « Annuler », sans quitter la page, puis se quittent', async ({ page }) => {
            const date = day(27);
            await page.goto(`/${date}`);
            await page.getByRole('button', { name: 'Réglages' }).click();
            await expect(connectedLine(page)).toBeVisible();
            await page.getByLabel('Adresse de Jira').fill('https://exemple.atlassian.net');
            await pasteToken(page, 'nouveau-jeton');
            await page.keyboard.press('Escape');
            await expectAccessible(page);

            await page.getByRole('button', { name: 'Annuler' }).click();

            await expect(page.getByText(LEAVE_MESSAGE)).toHaveCount(0);
            await expect(page.getByRole('button', { name: 'Annuler' })).toHaveCount(0);
            await expect(page).toHaveURL(/\/reglages$/);
            await expect(page.getByLabel('Adresse de Jira')).toHaveValue(JIRA_ACCOUNT.site);
            expect(await page.getByLabel("Jeton d'API").inputValue()).toHaveLength(16);
            await expect(connectedLine(page)).toBeVisible();
            const save = page.getByRole('button', { name: 'Enregistrer' });
            await expect(save).toHaveAttribute('aria-disabled', 'true');
            await expect(save).toBeFocused();
            await expect(save).not.toHaveAttribute('aria-describedby');

            await page.keyboard.press('Escape');
            await expect(page).toHaveURL(new RegExp(`/${date}$`));
        });

        test('se montrent sous la barre quand la page a défilé loin d’eux', async ({ page }) => {
            await page.setViewportSize({ width: 1024, height: 720 });
            await page.goto('/reglages');
            await expect(connectedLine(page)).toBeVisible();
            await pasteToken(page, 'nouveau-jeton');
            await page.evaluate(() => {
                window.scrollTo(0, document.body.scrollHeight);
            });
            await page.getByRole('heading', { name: 'Apparence' }).click();

            await page.keyboard.press('Escape');

            const message = await page.getByText(LEAVE_MESSAGE).boundingBox();
            const save = await page.getByRole('button', { name: 'Enregistrer' }).boundingBox();
            const bar = await page.getByRole('banner').boundingBox();
            if (message === null || save === null || bar === null) {
                throw new Error('Le message ne se mesure pas.');
            }
            expect(message.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
            // Juste assez : le message arrive contre la barre, pas au milieu de la fenêtre.
            expect(message.y).toBeLessThan(bar.y + bar.height + 8);
            expect(save.y + save.height).toBeLessThanOrEqual(720);
        });

        test('font demander au navigateur s’il faut partir, sans rien faire tant que rien n’a changé', async ({
            page,
        }) => {
            const asked: string[] = [];
            page.on('dialog', (dialog) => {
                asked.push(dialog.type());
                void dialog.accept();
            });
            await page.goto('/reglages');
            await expect(connectedLine(page)).toBeVisible();
            await page.getByLabel('Adresse de Jira').click();
            await page.reload();
            await expect(connectedLine(page)).toBeVisible();
            expect(asked).toEqual([]);

            await pasteToken(page, 'nouveau-jeton');
            await page.reload();

            expect(asked).toEqual(['beforeunload']);
            await expect(connectedLine(page)).toBeVisible();
            expect(await page.getByLabel("Jeton d'API").inputValue()).toHaveLength(16);
        });
    });
});

test.describe('la fenêtre Nouveau ticket', () => {
    test.use({ jira: { state: 'connected', unknown: 'not_found' } });

    test('cherche le ticket tapé dans Jira, et montre son titre à côté du champ', async ({ page, request }) => {
        const date = day(30);
        await clearDay(request, date);
        await page.route('**/api/tickets/SHOP-498/lookup', async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 500));
            await route.fallback();
        });
        await page.goto(`/${date}`);
        await doubleClickSlot(page, '15:15');
        const window = ticketWindow(page);
        const ticket = window.getByLabel('Ticket');

        await ticket.fill('SHOP-498');

        await expect(window.getByText('Recherche dans Jira…')).toBeVisible();
        await expect(window.getByText(FILTRE?.title ?? '')).toBeVisible();
        await expect(ticket).toHaveAccessibleDescription(FILTRE?.title ?? '');
        await window.getByText(FILTRE?.title ?? '').hover();
        await expect(page.getByRole('tooltip')).toHaveText(`Story, ${FILTRE?.title ?? ''}`);
        await page.mouse.move(0, 0, { steps: 5 });
        await expect(page.getByRole('tooltip')).toHaveCount(0);
        await expectAccessible(page);

        await window.getByRole('button', { name: 'Enregistrer' }).click();
        await expect(window).toHaveCount(0);
        // Le bloc porte le titre que Jira a donné.
        await expect(page.getByRole('list', { name: 'Saisies du jour' })).toContainText(FILTRE?.title ?? '');
    });

    test.describe('qui attend Jira', () => {
        test.use({ jira: { state: 'connected', unknown: 'not_found', lookupDelay: 1500 } });

        test('se tient comme pendant un envoi : rien ne s’y tape, rien ne la ferme ni n’en ouvre une autre', async ({
            page,
            request,
        }) => {
            const date = day(34);
            await writeDay(request, date, [
                { start: '09:00', end: '09:30', ticket: 'SHOP-519', comment: 'Reproduction' },
            ]);
            await page.goto(`/${date}`);

            // Chaque ticket tapé est inconnu de la page, ni favori ni de la journée : il se
            // cherche dans Jira. Une touche, Échap : ce qui part est ce que la fenêtre
            // montrait à l'Entrée.
            await doubleClickSlot(page, '11:00');
            let window = ticketWindow(page);
            await window.getByLabel('Ticket').fill('SHOP-530');
            await window.getByLabel('Ticket').press('Enter');
            await expect(window).toHaveAttribute('data-sending', '');
            await page.keyboard.press('2');
            await page.keyboard.press('Escape');
            await expect(window.getByLabel('Ticket')).toHaveValue('SHOP-530');
            await expect(window).toHaveCount(0);

            // La corbeille, la pause : le ticket changé s'enregistre, le bloc reste.
            await doubleClickSlot(page, '09:15');
            window = ticketWindow(page, 'Modifier le ticket');
            await window.getByLabel('Ticket').fill('SHOP-512');
            await window.getByLabel('Ticket').press('Enter');
            await window.getByRole('button', { name: 'Effacer' }).click();
            await window.getByRole('button', { name: 'Convertir en pause' }).click();
            await expect(window).toHaveCount(0);

            // Un autre créneau : la fenêtre s'enregistre d'abord, puis l'autre s'ouvre, vide.
            await doubleClickSlot(page, '14:00');
            window = ticketWindow(page);
            await window.getByLabel('Ticket').fill('SHOP-531');
            await window.getByLabel('Ticket').press('Enter');
            await doubleClickSlot(page, '16:00', NEAR_LEFT);
            await expect(window).toContainText('de 16:00 à 16:15');
            await expect(window.getByLabel('Ticket')).toHaveValue('');
            await window.getByLabel('Ticket').fill('OPS-21');
            await window.getByLabel('Ticket').press('Enter');
            await expect(window).toHaveCount(0);

            expect(await savedDay(request, date)).toEqual([
                { start: '09:00', end: '09:30', kind: 'work', ticket: 'SHOP-512', comment: 'Reproduction' },
                { start: '11:00', end: '11:15', kind: 'work', ticket: 'SHOP-530', comment: null },
                { start: '14:00', end: '14:15', kind: 'work', ticket: 'SHOP-531', comment: null },
                { start: '16:00', end: '16:15', kind: 'work', ticket: 'OPS-21', comment: null },
            ]);
            await expectGridMatchesBase(page, request, date);
        });
    });
});

test.describe('les titres', () => {
    test('se lisent dans les blocs, les favoris et le récapitulatif', async ({ page, request }) => {
        const date = day(40);
        await writeDay(request, date, [
            { start: '09:30', end: '11:15', ticket: 'SHOP-482', comment: 'Mapping des colonnes' },
            { start: '11:15', end: '11:30', ticket: 'SHOP-519', comment: 'Reproduction' },
        ]);
        await freezeTime(page, date, '15:20');
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`/${date}`);

        const blocks = page.getByRole('list', { name: 'Saisies du jour' });
        await expect(blocks.getByRole('listitem').first()).toContainText(EXPORT?.title ?? '');
        await expect(page.locator('[data-favorite]').first()).toContainText(EXPORT?.title ?? '');
        const recap = page.getByRole('region', { name: 'Tickets du jour' });
        await expect(recap).toContainText(`SHOP-482, Story`);
        await expect(recap).toContainText(EXPORT?.title ?? '');

        // Un bloc n'a pas d'infobulle : le récapitulatif écrit le titre coupé en entier,
        // et le lecteur d'écran lit le type et le titre dans le bloc.
        await page.clock.resume();
        const bug = blocks.getByRole('listitem').nth(1);
        await bug.hover();
        // Plus que le délai d'une infobulle, le pointeur toujours sur le bloc.
        await page.waitForTimeout(800);
        await expect(page.getByRole('tooltip')).toHaveCount(0);
        await expect(bug).toContainText('SHOP-519, Bug');
        await expect(bug).toContainText(JIRA_TICKETS['SHOP-519']?.title ?? '');
        await expect(recap).toContainText(JIRA_TICKETS['SHOP-519']?.title ?? '');
    });

    test('du favori qu’on renomme est son texte indicatif', async ({ page }) => {
        await page.goto(`/${day(42)}`);
        const card = page.locator('[data-favorite]').filter({ hasText: 'SHOP-482' });

        await card.dblclick();

        await expect(page.getByRole('textbox', { name: 'Nom' })).toHaveAttribute('placeholder', EXPORT?.title ?? '');
    });
});
