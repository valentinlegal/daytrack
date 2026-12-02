import { act } from 'react';

import type {
    CheckResult,
    JiraApi,
    JiraConnection,
    JiraForm,
    LinkResult,
    TestResult,
} from '../../../assets/jira/jiraApi';
import type { Violation } from '../../../assets/serverApi';

/**
 * Le formulaire de connexion à Jira monté dans jsdom, sur la bienvenue comme dans les
 * réglages : un Jira qui ne répond que quand le test le décide, et ce qu'on lit et fait
 * sur la page, comme au clavier et à la souris.
 */

export const STORED: JiraConnection = {
    site: 'https://jira',
    email: 'dev@daytrack.test',
    account: 'Compte de développement',
    refusal: null,
    missingScopes: [],
};

/** Le refus d'un jeton ou d'une adresse e-mail (src/Controller/Api/JiraController.php). */
export const REFUSED = 'Jira refuse cette adresse e-mail ou ce jeton. Vérifiez-les, ou créez un nouveau jeton.';

/**
 * Laisse filer les promesses en route avant que React dessine, comme dans le navigateur, où
 * son rendu attend la tâche suivante : ce qui se décide entre une réponse et son rendu se voit.
 */
export function settle(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

/** Une réponse qui n'arrive que quand le test la donne. */
interface Held<T> {
    readonly promise: Promise<T>;
    readonly give: (value: T) => void;
    /** Le serveur ne répond pas. */
    readonly fail: () => void;
}

function held<T>(): Held<T> {
    let give: (value: T) => void = () => undefined;
    let fail: () => void = () => undefined;
    const promise = new Promise<T>((resolve, reject) => {
        give = resolve;
        fail = () => {
            reject(new Error('réseau'));
        };
    });

    return { promise, give, fail };
}

/** Un Jira, vu par le serveur, qui ne répond que quand le test le décide. */
export class HeldJira implements JiraApi {
    private readonly checked = held<CheckResult>();
    /** Les connexions qu'on a voulu enregistrer, dans l'ordre. */
    readonly sent: JiraForm[] = [];
    private readonly links: Held<LinkResult>[] = [];
    private readonly tests: Held<TestResult>[] = [];

    constructor(private readonly stored: JiraConnection | null = STORED) {}

    connection(): Promise<JiraConnection | null> {
        return Promise.resolve(this.stored);
    }

    check(): Promise<CheckResult> {
        return this.checked.promise;
    }

    test(): Promise<TestResult> {
        const answer = held<TestResult>();
        this.tests.push(answer);

        return answer.promise;
    }

    link(form: JiraForm): Promise<LinkResult> {
        this.sent.push(form);
        const answer = held<LinkResult>();
        this.links.push(answer);

        return answer.promise;
    }

    lookup(): never {
        throw new Error('Le formulaire de connexion ne cherche pas de ticket.');
    }

    refresh(): never {
        throw new Error('Le formulaire de connexion ne relit pas de titre.');
    }

    /** Jira dit enfin ce qu'il pense du jeton enregistré. */
    async verified(result: CheckResult): Promise<void> {
        await answer(this.checked, result);
    }

    /** Jira accepte le dernier enregistrement ; le serveur peut réécrire ce qu'il garde, comme l'adresse. */
    async accept(account = STORED.account, kept: Partial<Pick<JiraConnection, 'site' | 'email'>> = {}): Promise<void> {
        const { site, email } = this.sent.at(-1) ?? STORED;
        const connection = { ...(this.stored ?? STORED), site, email, account, ...kept };
        await answer(this.links.at(-1), { status: 'linked', connection });
    }

    /** Le serveur refuse le dernier enregistrement, chaque motif sous son champ. */
    async refuse(...violations: Violation[]): Promise<void> {
        await answer(this.links.at(-1), { status: 'invalid', violations });
    }

    /** Jira accepte le dernier essai de connexion. */
    async acceptTest(account = STORED.account): Promise<void> {
        await answer(this.tests.at(-1), { status: 'connected', account });
    }

    /** Le serveur refuse le dernier essai de connexion, chaque motif sous son champ. */
    async refuseTest(...violations: Violation[]): Promise<void> {
        await answer(this.tests.at(-1), { status: 'invalid', violations });
    }

    /** Le dernier essai de connexion n'obtient aucune réponse. */
    async failTest(): Promise<void> {
        await fail(this.tests.at(-1));
    }

    /** Le dernier enregistrement n'obtient aucune réponse. */
    async failLink(): Promise<void> {
        await fail(this.links.at(-1));
    }
}

async function fail<T>(waiting: Held<T> | undefined): Promise<void> {
    if (waiting === undefined) {
        throw new Error('Personne n’attend cette réponse.');
    }
    await act(async () => {
        waiting.fail();
        await settle();
    });
}

async function answer<T>(waiting: Held<T> | undefined, result: T): Promise<void> {
    if (waiting === undefined) {
        throw new Error('Personne n’attend cette réponse.');
    }
    await act(async () => {
        waiting.give(result);
        await settle();
    });
}

/** Le champ de ce libellé. */
export function field(label: string): HTMLInputElement {
    const target = [...document.querySelectorAll('label')].find((found) => found.textContent === label)?.htmlFor;
    const input = target === undefined ? null : document.getElementById(target);
    if (!(input instanceof HTMLInputElement)) {
        throw new Error(`La page n’a pas de champ « ${label} ».`);
    }

    return input;
}

/** Le bouton de ce nom. */
export function button(name: string): HTMLButtonElement {
    const found = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent === name);
    if (found === undefined) {
        throw new Error(`La page n’a pas de bouton « ${name} ».`);
    }

    return found;
}

/** Les noms des boutons de la page. */
export function buttons(): (string | null)[] {
    return [...document.querySelectorAll('button')].map((candidate) => candidate.textContent);
}

/** Ce que le lecteur d'écran lit sous un élément : les messages qu'il désigne. */
export function description(element: HTMLElement): string {
    return (element.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
}

/** Tape dans un champ, comme le navigateur : sous la copie que React en garde. */
export function type(input: HTMLInputElement, value: string): void {
    act(() => {
        input.focus();
        Reflect.set(HTMLInputElement.prototype, 'value', value, input);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

export function focus(element: HTMLElement): void {
    act(() => {
        element.focus();
    });
}

/**
 * Un clic de souris, qui donne le focus à ce qu'il vise. Vrai si le navigateur aurait
 * suivi le lien : jsdom, lui, ne quitte jamais la page.
 */
export async function click(element: HTMLElement): Promise<boolean> {
    let followed = true;
    await act(async () => {
        element.focus();
        followed = element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        await settle();
    });

    return followed;
}
