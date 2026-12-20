import type { Page } from '@playwright/test';

import { freezeTime } from './day';
import { expect, expectAccessible, expectScreen, test, THEMES, viewportsOf } from './fixtures';
import { serveSampleConnection } from './jira';
import { pinFooter, SAMPLE_SETTINGS } from './settings';

/**
 * Les écrans des réglages : la page entière — `reglages` —, la grille des teintes ouverte
 * sur « Support client » — `reglages-couleur` — et la page défilée, sa barre restée en
 * haut — `reglages-defile` —, la section Jira modifiée qu'on quitte —
 * `reglages-jira-modifiee` —, Ctrl/⌘+S sans rien à enregistrer — `reglages-enregistre` —,
 * l'objectif du vendredi refusé, le refus sous la rangée — `reglages-objectif-refus` —, et le
 * message du serveur MCP tout juste copié — `reglages-mcp-copie`.
 * Chacun a sa capture de référence à 1440 × 900 dans les deux thèmes, `reglages` aussi à
 * 1024 × 720, où sa barre se resserre, et son contrôle d'accessibilité. Le compte et les
 * réglages d'exemple sont servis à la page.
 */
const SCREENS: {
    name: string;
    reach: (page: Page) => Promise<void>;
    reflows?: 1280;
    /** L'heure s'arrête : « copié » ne part pas avant la capture. */
    frozen?: boolean;
}[] = [
    { name: 'reglages', reflows: 1280, reach: () => Promise.resolve() },
    {
        name: 'reglages-couleur',
        reach: async (page) => {
            await page.getByRole('button', { name: 'Teinte de Support client, cyan' }).click();
            await expect(page.getByRole('menuitemradio', { name: 'Cyan' })).toBeFocused();
        },
    },
    {
        name: 'reglages-jira-modifiee',
        reach: async (page) => {
            await page.getByLabel("Jeton d'API").focus();
            await page.keyboard.type('nouveau-jeton');
            await page.keyboard.press('Escape');
            await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeFocused();
        },
    },
    {
        name: 'reglages-enregistre',
        reach: async (page) => {
            await page.keyboard.press('ControlOrMeta+s');
            await expect(
                page.getByRole('status').filter({ hasText: 'Toutes les modifications sont enregistrées.' }),
            ).toBeVisible();
        },
    },
    {
        name: 'reglages-objectif-refus',
        reach: async (page) => {
            const friday = page.getByRole('textbox', { name: 'Objectif du vendredi' });
            await friday.fill('6h20');
            await page.keyboard.press('Enter');
            await expect(friday).toHaveAttribute('aria-invalid', 'true');
        },
    },
    {
        name: 'reglages-defile',
        reach: async (page) => {
            // À mi-hauteur : la colonne remonte de 400 px.
            await page.evaluate(() => {
                window.scrollTo(0, 400);
            });
            await page.mouse.move(0, 0);
        },
    },
    {
        name: 'reglages-mcp-copie',
        frozen: true,
        reach: async (page) => {
            await page.getByRole('button', { name: 'Copier le message' }).click();
            await expect(page.getByRole('button', { name: 'Message copié' })).toBeVisible();
            await page.evaluate(() => {
                window.scrollTo(0, document.documentElement.scrollHeight);
            });
            await page.mouse.move(0, 0);
        },
    },
];

test.describe('reglages-type-long', () => {
    // Un nom sur trois lignes, parmi les types d'exemple.
    test.use({
        settings: {
            ...SAMPLE_SETTINGS,
            issueTypes: [
                {
                    id: '0199a3c4-0000-7000-8000-000000000011',
                    name: 'Demande de changement soumise au comité d’architecture',
                    color: 'ambre',
                },
                ...SAMPLE_SETTINGS.issueTypes,
            ],
        },
    });

    for (const [, viewport] of viewportsOf()) {
        for (const { scheme, name } of THEMES) {
            test(`reglages-type-long, ${String(viewport.width)} × ${String(viewport.height)}, ${name}`, async ({
                page,
            }, testInfo) => {
                await page.setViewportSize(viewport);
                await page.emulateMedia({ colorScheme: scheme });
                await serveSampleConnection(page, { state: 'connected' });
                await page.goto('/reglages');
                await expect(page.getByText('Connecté à Jira en tant que Camille Martin.')).toBeVisible();
                await pinFooter(page);
                await page.evaluate(() => {
                    window.scrollTo(0, 400);
                });
                await page.mouse.move(0, 0);

                await expectScreen(page, testInfo, `reglages-type-long-${String(viewport.width)}-${name}.png`, false);
            });
        }
    }
});

test.describe('les écrans des réglages', () => {
    test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

    for (const screen of SCREENS) {
        test.describe(screen.name, () => {
            for (const [, viewport] of viewportsOf(screen.reflows)) {
                for (const { scheme, name } of THEMES) {
                    test(`${screen.name}, ${String(viewport.width)} × ${String(viewport.height)}, ${name}`, async ({
                        page,
                    }, testInfo) => {
                        await page.setViewportSize(viewport);
                        await page.emulateMedia({ colorScheme: scheme });
                        if (screen.frozen === true) {
                            await freezeTime(page, '2026-10-06', '15:20');
                        }
                        await serveSampleConnection(page, { state: 'connected' });
                        await page.goto('/reglages');
                        await expect(page.getByText('Connecté à Jira en tant que Camille Martin.')).toBeVisible();
                        await pinFooter(page);

                        await screen.reach(page);
                        // Une page défilée — à mi-hauteur, ou jusqu'à la grille des teintes
                        // qu'on ouvre — se capture telle qu'on la voit, sa barre en haut.
                        await expectScreen(
                            page,
                            testInfo,
                            `${screen.name}-${String(viewport.width)}-${name}.png`,
                            screen.name === 'reglages',
                        );

                        if (viewport.width === 1440) {
                            // Le contrôle a besoin que l'heure tourne.
                            if (screen.frozen === true) {
                                await page.clock.resume();
                            }
                            await expectAccessible(page);
                        }
                    });
                }
            }
        });
    }
});
