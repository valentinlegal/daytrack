import { type FocusEvent, type RefObject, useEffect, useRef, useState } from 'react';

import { Field } from '../components/Field';
import { CheckIcon } from '../components/icons';
import { aims, refusalOf, type Violation } from '../serverApi';
import { TokenHelp } from './TokenHelp';

export type JiraField = 'site' | 'email' | 'token';

export type JiraFieldErrors = Readonly<Record<JiraField, string | null>>;

export const NO_FIELD_ERRORS: JiraFieldErrors = { site: null, email: null, token: null };

/**
 * Les refus du serveur, sous leur champ (src/Controller/Api/JiraController.php). Un refus
 * qui ne nomme ni l'adresse ni l'e-mail se dit sous le jeton.
 */
export function fieldErrorsOf(violations: readonly Violation[]): JiraFieldErrors {
    return {
        site: refusalOf(violations, 'site'),
        email: refusalOf(violations, 'email'),
        token: violations.find((violation) => !aims(violation, 'site') && !aims(violation, 'email'))?.message ?? null,
    };
}

/** Le premier champ refusé, dans l'ordre de l'écran : le curseur y va. */
function firstRefused(errors: JiraFieldErrors): JiraField | null {
    return (['site', 'email', 'token'] as const).find((field) => errors[field] !== null) ?? null;
}

/**
 * Les champs de la connexion, sur la page de bienvenue comme dans les réglages : ce qu'on
 * y tape, leurs refus, et le curseur, qui va au premier champ refusé, là où est le message.
 *
 * @param focus le champ où poser le curseur à l'ouverture
 */
export function useJiraForm(
    initialValues: () => Record<JiraField, string>,
    initialErrors: () => JiraFieldErrors,
    focus: JiraField | null = null,
) {
    const [values, setValues] = useState(initialValues);
    const [errors, setErrors] = useState(initialErrors);
    const siteRef = useRef<HTMLInputElement>(null);
    const emailRef = useRef<HTMLInputElement>(null);
    const tokenRef = useRef<HTMLInputElement>(null);
    // Un objet neuf à chaque demande : le même champ refusé deux fois y retourne.
    const [focusAt, setFocusAt] = useState<{ field: JiraField } | null>(focus === null ? null : { field: focus });

    useEffect(() => {
        if (focusAt !== null) {
            ({ site: siteRef, email: emailRef, token: tokenRef })[focusAt.field].current?.focus();
        }
    }, [focusAt]);

    return {
        values,
        setValues,
        errors,
        setErrors,
        refs: { siteRef, emailRef, tokenRef },
        /** Pose les refus sous leur champ, et le curseur sur le premier. */
        refuse: (next: JiraFieldErrors) => {
            setErrors(next);
            const field = firstRefused(next);
            if (field !== null) {
                setFocusAt({ field });
            }
        },
    };
}

/**
 * Les trois champs de la connexion à Jira, sur la page de bienvenue comme dans les
 * réglages, et l'aide pour créer le jeton sous le sien.
 */
export function JiraFields({
    values,
    errors,
    siteRef,
    emailRef,
    tokenRef,
    onChange,
    onTokenFocus,
    onTokenBlur,
}: {
    values: Readonly<Record<JiraField, string>>;
    errors: JiraFieldErrors;
    siteRef: RefObject<HTMLInputElement | null>;
    emailRef: RefObject<HTMLInputElement | null>;
    tokenRef: RefObject<HTMLInputElement | null>;
    onChange: (field: JiraField, value: string) => void;
    onTokenFocus?: (event: FocusEvent<HTMLInputElement>) => void;
    onTokenBlur?: () => void;
}) {
    return (
        <>
            <Field
                ref={siteRef}
                label="Adresse de Jira"
                type="url"
                // L'adresse du site, que montre le navigateur dans Jira : jamais celle de
                // la passerelle, que DayTrack trouve seul.
                placeholder="https://exemple.atlassian.net"
                value={values.site}
                error={errors.site}
                onChange={(event) => {
                    onChange('site', event.target.value);
                }}
            />
            <Field
                ref={emailRef}
                label="Adresse e-mail"
                type="email"
                value={values.email}
                error={errors.email}
                onChange={(event) => {
                    onChange('email', event.target.value);
                }}
            />
            <Field
                ref={tokenRef}
                label="Jeton d'API"
                type="password"
                value={values.token}
                error={errors.token}
                onFocus={onTokenFocus}
                onBlur={onTokenBlur}
                onChange={(event) => {
                    onChange('token', event.target.value);
                }}
            />
            <TokenHelp />
        </>
    );
}

/** « Connecté à Jira en tant que Camille Martin. », l'icône en face de la première ligne. */
export function ConnectedLine({ account }: { account: string }) {
    return (
        <p role="status" className="text-sm leading-(--lh) text-ink">
            <ConnectedText account={account} />
        </p>
    );
}

/** Le texte de la ligne d'état, sans sa région : les réglages la gardent en place (JiraSection). */
export function ConnectedText({ account }: { account: string }) {
    return (
        <span className="flex items-start gap-2">
            <span className="first-line-icon flex">
                <CheckIcon />
            </span>
            Connecté à Jira en tant que {account}.
        </span>
    );
}
