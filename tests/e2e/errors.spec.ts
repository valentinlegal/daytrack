import { expect, expectAccessible, expectScreen, test, THEMES } from './fixtures';

/**
 * Les pages d'erreur du serveur : la page introuvable — `erreur-introuvable` — et l'erreur
 * du serveur, ses deux boutons et la commande du journal — `erreur-serveur`. Chacune a sa
 * capture de référence à 1440 × 900 dans les deux thèmes, et son contrôle d'accessibilité ;
 * leur disposition ne change pas avec la largeur.
 *
 * En développement, Symfony montre à leur place sa page de débogage : elles se demandent par
 * son aperçu, /_error/<code>, qui rend la page de l'image publiée.
 */
const PAGES = [
    { screen: 'erreur-introuvable', code: 404, title: 'Page introuvable' },
    { screen: 'erreur-serveur', code: 500, title: 'Erreur du serveur' },
] as const;

test.describe("les pages d'erreur", () => {
    // Le navigateur écrit dans la console le code d'erreur de la page qu'il reçoit.
    test.use({ expectedErrors: [/the server responded with a status of (404|500)/] });

    for (const { screen, code, title } of PAGES) {
        for (const { scheme, name } of THEMES) {
            test(`${screen}, ${name}`, async ({ page }, testInfo) => {
                await page.setViewportSize({ width: 1440, height: 900 });
                await page.emulateMedia({ colorScheme: scheme });
                await page.goto(`/_error/${String(code)}`);
                await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();

                await expectScreen(page, testInfo, `${screen}-1440-${name}.png`);
                await expectAccessible(page);
            });
        }
    }
});

/**
 * L'erreur d'affichage — `erreur-ecran` — : la même page, rendue par l'application quand
 * son écran s'arrête. La journée lit l'heure par Intl.DateTimeFormat#formatToParts pendant
 * son rendu : qu'elle lève, et l'écran s'arrête comme sur n'importe quelle erreur du
 * navigateur, sans route ni code de test dans l'application.
 */
test.describe("l'erreur d'affichage", () => {
    // React écrit l'erreur attrapée dans la console.
    test.use({ expectedErrors: [/Panne provoquée/] });

    for (const { scheme, name } of THEMES) {
        test(`erreur-ecran, ${name}`, async ({ page }, testInfo) => {
            await page.setViewportSize({ width: 1440, height: 900 });
            await page.emulateMedia({ colorScheme: scheme });
            await page.addInitScript(() => {
                Intl.DateTimeFormat.prototype.formatToParts = () => {
                    throw new Error('Panne provoquée');
                };
            });
            await page.goto('/2026-10-05');
            await expect(page.getByRole('alert').getByRole('heading', { level: 1 })).toHaveText("Erreur d'affichage");
            await expect(page).toHaveTitle("DayTrack, erreur d'affichage");

            await expectScreen(page, testInfo, `erreur-ecran-1440-${name}.png`);
            await expectAccessible(page);
        });
    }
});
