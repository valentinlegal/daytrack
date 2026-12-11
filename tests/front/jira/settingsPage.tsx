import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { CheckResult, JiraConnection } from '../../../assets/jira/jiraApi';
import type { SettingsApi } from '../../../assets/settings/settingsApi';
import { SettingsScreen } from '../../../assets/settings/SettingsScreen';
import { button, click, field, HeldJira, settle, STORED, type } from './jiraForm';

export const CONNECTED: CheckResult = { status: 'connected', account: STORED.account, missingScopes: [] };

/** Les réglages de la journée, que ces tests ne changent pas. */
const SETTINGS: SettingsApi = {
    read: () =>
        Promise.resolve({
            objectives: [450, 450, 450, 450, 450, 450, 450],
            workingDays: [1, 2, 3, 4, 5],
            issueTypes: [],
        }),
    setHabitualObjective: () => Promise.reject(new Error('L’objectif ne change pas ici.')),
    setWorkingDay: () => Promise.reject(new Error('Les jours ne changent pas ici.')),
    recolor: () => Promise.reject(new Error('Les teintes ne changent pas ici.')),
};

/**
 * La page Réglages montée dans jsdom, face à un Jira qui répond quand le test le décide,
 * et ce qu'on y fait comme au clavier et à la souris.
 */
export class SettingsPage {
    readonly jira: HeldJira;
    /** Ce que la vérification du jeton a passé au bandeau de la journée. */
    readonly checks: CheckResult[] = [];
    /** Les départs de la page : vers la journée, par la flèche acceptée, ou par un lien suivi. */
    departures = 0;
    /**
     * Pour chaque départ vers la journée ou par la flèche, si le navigateur aurait demandé
     * s'il faut partir, au moment même : le logo, qui part au même moment, recharge la page.
     */
    readonly askedOnDeparture: boolean[] = [];
    private readonly leaveRef = { current: () => Promise.resolve(true) };
    private readonly root: Root;

    constructor(stored: JiraConnection) {
        this.jira = new HeldJira(stored);
        const container = document.createElement('div');
        document.body.append(container);
        this.root = createRoot(container);
    }

    async open(): Promise<void> {
        await act(async () => {
            this.root.render(
                <SettingsScreen
                    christmas={false}
                    jiraApi={this.jira}
                    settingsApi={SETTINGS}
                    backDate="2026-10-06"
                    focusToken={false}
                    leaveRef={this.leaveRef}
                    onChecked={(result) => {
                        this.checks.push(result);
                    }}
                    onLinked={() => undefined}
                    onBack={() => {
                        this.depart();
                    }}
                />,
            );
            await settle();
        });
    }

    close(): void {
        act(() => {
            this.root.unmount();
        });
    }

    /** Jira dit enfin ce qu'il pense du jeton enregistré. */
    verified(result: CheckResult = CONNECTED): Promise<void> {
        return this.jira.verified(result);
    }

    get token(): HTMLInputElement {
        return field("Jeton d'API");
    }

    get save(): HTMLButtonElement {
        return button('Enregistrer');
    }

    get back(): HTMLAnchorElement {
        return this.link('nav a', '« Retour à la journée »');
    }

    get logo(): HTMLAnchorElement {
        return this.link('a[href="/"]', 'logo');
    }

    /** Ce que dit la ligne d'état, vide tant qu'elle n'a rien à dire. */
    statusLine(): string {
        return this.regions()[0] ?? '';
    }

    /** Ce que dit la section quand on veut quitter la page, vide sinon. */
    leaveMessage(): string {
        return this.regions()[1] ?? '';
    }

    /** Un jeton collé par-dessus les seize points, que le focus sélectionne. */
    paste(token: string): void {
        type(this.token, token);
    }

    async escape(): Promise<void> {
        await act(async () => {
            (document.activeElement ?? document.body).dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
            );
            await settle();
        });
    }

    /** Un lien de la barre : le navigateur le suivrait, sauf si la page le retient. */
    async follow(link: HTMLAnchorElement): Promise<void> {
        this.departures += (await click(link)) ? 1 : 0;
    }

    /** La flèche Précédent du navigateur, que l'application fait passer par la page. */
    async arrow(): Promise<void> {
        await act(async () => {
            void this.leaveRef.current().then((left) => {
                if (left) {
                    this.depart();
                }
            });
            await settle();
        });
    }

    private depart(): void {
        this.departures += 1;
        const unload = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(unload);
        this.askedOnDeparture.push(unload.defaultPrevented);
    }

    private link(selector: string, name: string): HTMLAnchorElement {
        const found = document.querySelector<HTMLAnchorElement>(selector);
        if (found === null) {
            throw new Error(`La page n’a pas de lien ${name}.`);
        }

        return found;
    }

    private regions(): string[] {
        return [...document.querySelectorAll('form[aria-label="Connexion à Jira"] [role="status"]')].map(
            (region) => region.textContent,
        );
    }
}
