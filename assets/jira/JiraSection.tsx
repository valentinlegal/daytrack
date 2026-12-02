import { type RefObject, useEffect, useEffectEvent, useId, useRef, useState } from 'react';

import { Button } from '../components/Button';
import { FieldWarning, GeneralError } from '../components/Field';
import { UNSAVED } from '../serverApi';
import { UNREAD } from '../settings/settingsEditor';
import { SettingsSection } from '../settings/SettingsSection';
import type { CheckResult, JiraApi, JiraConnection, TokenRefusal } from './jiraApi';
import { isTokenRefusal, TOKEN_EXPIRED } from './jiraStatus';
import {
    ConnectedText,
    fieldErrorsOf,
    type JiraField,
    type JiraFieldErrors,
    JiraFields,
    NO_FIELD_ERRORS,
    useJiraForm,
} from './JiraFields';
import { SCOPES } from './TokenHelp';

/**
 * Le jeton enregistré ne revient jamais au navigateur : son champ montre seize points,
 * comme un mot de passe rempli, et ces caractères ne partent jamais.
 */
const STORED_TOKEN = '0'.repeat(16);

/** Ce que Jira reproche au jeton enregistré, sous son champ (src/Controller/Api/JiraController.php). */
const STORED_TOKEN_REFUSALS: Record<TokenRefusal, string> = {
    refused: `${TOKEN_EXPIRED} Créez-en un nouveau, puis collez-le ici.`,
    missing_scope: `Il manque à ce jeton un périmètre dont DayTrack a besoin. Créez-en un nouveau avec ${SCOPES.slice(0, -1).join(', ')} et ${SCOPES.at(-1) ?? ''}.`,
};

/** Les champs d'une connexion enregistrée : le jeton n'y est que seize points. */
function valuesOf(connection: JiraConnection | null): Record<JiraField, string> {
    return { site: connection?.site ?? '', email: connection?.email ?? '', token: STORED_TOKEN };
}

/** Le jeton qui part : celui qu'on a tapé, ou null pour garder l'enregistré. */
function typedToken(values: Readonly<Record<JiraField, string>>, tokenTyped: boolean): string | null {
    return tokenTyped && values.token !== '' ? values.token : null;
}

/** Ce qui est dans les champs diffère de ce qui est enregistré : un jeton vidé ne change rien. */
function differs(saved: JiraConnection, values: Readonly<Record<JiraField, string>>, tokenTyped: boolean): boolean {
    return values.site !== saved.site || values.email !== saved.email || typedToken(values, tokenTyped) !== null;
}

/** Ce que Jira reproche au jeton enregistré, sous son champ. */
function errorsOf(connection: JiraConnection | null): JiraFieldErrors {
    return connection?.refusal == null
        ? NO_FIELD_ERRORS
        : { ...NO_FIELD_ERRORS, token: STORED_TOKEN_REFUSALS[connection.refusal] };
}

/** Ce qu'a donné l'enregistrement qu'on attendait, s'il y en avait un. */
export type JiraOutcome = 'none' | 'linked' | 'refused' | 'failed';

/** La section Jira, vue de la page qui la porte. */
export interface JiraPending {
    /** Attend l'enregistrement en route. */
    readonly settled: () => Promise<JiraOutcome>;
    /** Ce qui est dans les champs diffère de ce qui est enregistré. */
    readonly modified: () => boolean;
    /** Teste et enregistre ce qui est dans les champs, comme « Enregistrer ». */
    readonly save: () => void;
    /**
     * Quelqu'un veut quitter la page : faux si rien ne l'en empêche, sinon la section le dit.
     * Le curseur va sur « Enregistrer », sauf quand un refus vient de le poser sur son champ.
     */
    readonly retain: (outcome: JiraOutcome) => boolean;
}

/**
 * La section Jira des réglages.
 *
 * La connexion enregistrée, que la page lit avant de s'afficher, remplit les champs dès
 * la première image. Le jeton se vérifie ensuite : la ligne d'état dit le compte, ou le
 * champ du jeton dit ce que Jira lui reproche. « Enregistrer » ne sert que si quelque
 * chose a changé ; il teste avant de garder, et un refus laisse l'ancienne connexion en
 * place. Ce qui n'est pas enregistré retient sur la page, qui le dit ici. Les champs
 * restent modifiables pendant l'enregistrement : sa réponse vaut pour ce qui est parti,
 * et ce qu'on a tapé entre-temps reste, à enregistrer à son tour.
 */
export function JiraSection({
    api,
    stored,
    unread,
    focusToken,
    pendingRef,
    onChecked,
    onLinked,
}: {
    api: JiraApi;
    /** La connexion enregistrée, lue par la page. */
    stored: JiraConnection | null;
    /** Elle n'a pas pu se lire. */
    unread: boolean;
    /** Ouverte par « Mettre à jour le jeton » : le curseur va au champ du jeton. */
    focusToken: boolean;
    pendingRef: RefObject<JiraPending | null>;
    /** Ce que la vérification du jeton enregistré a donné : le bandeau le suit aussi. */
    onChecked: (result: CheckResult) => void;
    onLinked: (connection: JiraConnection) => void;
}) {
    const [saved, setSaved] = useState<JiraConnection | null>(stored);
    const { values, setValues, errors, setErrors, refs, refuse } = useJiraForm(
        () => valuesOf(stored),
        () => errorsOf(stored),
        focusToken && stored !== null ? 'token' : null,
    );
    const [tokenTyped, setTokenTyped] = useState(false);
    const [general, setGeneral] = useState<string | null>(unread ? UNREAD : null);
    // Le compte que Jira a confirmé pour ce qui est enregistré.
    const [account, setAccount] = useState<string | null>(null);
    // La ligne d'état se tait tant que les champs parlent d'autre chose que de ce compte :
    // un refus, ou une vérification arrivée pendant qu'on tapait.
    const [withheld, setWithheld] = useState(false);
    // Chaque connexion vérifiée entre de nouveau dans la ligne d'état, qui se redit.
    const [verified, setVerified] = useState(0);
    // La ligne du compte enregistré garde sa place tant qu'elle peut encore paraître :
    // pas pour un jeton que Jira refusait déjà, dont le refus se dit sous le champ.
    const [reserving, setReserving] = useState(stored !== null && stored.refusal === null);
    const [sending, setSending] = useState(false);
    const savingRef = useRef<Promise<JiraOutcome> | null>(null);
    // On a voulu quitter la page avec ce qui est dans les champs.
    const [leaveAsked, setLeaveAsked] = useState(false);
    const leaveId = useId();
    const leaveRef = useRef<HTMLDivElement>(null);
    const saveRef = useRef<HTMLButtonElement>(null);
    // Chaque demande compte : « Enregistrer » reprend le curseur même s'il l'a déjà eu.
    const [saveFocus, setSaveFocus] = useState(0);

    /**
     * La connexion enregistrée, telle qu'elle est désormais : l'ancien jeton reste.
     *
     * @param confirmed Jira vient d'accepter le jeton : la ligne d'état dit le compte
     */
    const show = (connection: JiraConnection, confirmed: boolean) => {
        setSaved(connection);
        setValues(valuesOf(connection));
        setTokenTyped(false);
        setErrors(errorsOf(connection));
        setAccount(confirmed ? connection.account : null);
        setWithheld(false);
        setLeaveAsked(false);
        if (confirmed) {
            setVerified((count) => count + 1);
        }
    };

    // La vérification du jeton, qui attend Jira, dit le compte, ou le refus sous le jeton,
    // tant qu'on n'a encore rien tapé. Ce qu'on tape ne se perd jamais.
    const editedRef = useRef(false);
    // Une connexion vient d'être enregistrée : la vérification partie avant parle de
    // l'ancien jeton, et ne dit plus rien, ni ici ni au bandeau.
    const linkedRef = useRef(false);
    const onLoaded = useEffectEvent((checked: CheckResult) => {
        if (linkedRef.current) {
            return;
        }
        onChecked(checked);
        if (stored === null) {
            return;
        }
        // Jira muet ne dit rien du jeton : ce qui était enregistré tient.
        const refusal = isTokenRefusal(checked.status)
            ? checked.status
            : checked.status === 'connected'
              ? null
              : stored.refusal;
        const connection = { ...stored, account: checked.account ?? stored.account, refusal };
        // Le champ du jeton vidé garde le curseur : un collage s'ajouterait aux points.
        const tokenCleared = tokenTyped && values.token === '';
        if (editedRef.current || tokenCleared) {
            // Ce qu'on a tapé reste : ce que Jira a dit attend qu'on revienne à l'enregistré.
            setSaved(connection);
            setAccount(checked.status === 'connected' ? connection.account : null);
            if (editedRef.current) {
                setWithheld(true);
            } else {
                setErrors(errorsOf(connection));
            }
        } else {
            show(connection, checked.status === 'connected');
        }
        // Refusé, le jeton le dit sous son champ : la ligne ne paraîtra pas, elle rend sa
        // place. Jira muet, elle la garde, et la page ne bouge pas.
        if (refusal !== null) {
            setReserving(false);
        }
    });
    useEffect(() => {
        let current = true;
        void api.check().then(
            (checked) => {
                if (current) {
                    onLoaded(checked);
                }
            },
            () => undefined,
        );

        return () => {
            current = false;
        };
    }, [api]);

    // Le curseur va sur « Enregistrer » quand la page retient. Là, le message et les boutons
    // se montrent, d'un coup : la page a pu défiler loin de la section.
    useEffect(() => {
        if (saveFocus > 0) {
            // Sans quoi le navigateur centrerait le bouton dans la fenêtre.
            saveRef.current?.focus({ preventScroll: true });
            leaveRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
            saveRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
    }, [saveFocus]);

    const token = typedToken(values, tokenTyped);
    const changed = saved !== null && differs(saved, values, tokenTyped);

    // Lu entre un enregistrement réussi et son rendu : la page peut déjà partir.
    const changedRef = useRef(changed);
    // Ce que montrent les champs, relu par la réponse d'un enregistrement : on a pu y taper
    // pendant qu'elle attendait.
    const fieldsRef = useRef({ values, tokenTyped });

    /** Revenue à ce qui est enregistré, la section en reprend tout l'état. */
    const backToSaved = (connection: JiraConnection) => {
        editedRef.current = false;
        setErrors(errorsOf(connection));
        setGeneral(null);
        setWithheld(false);
        setLeaveAsked(false);
    };

    const edit = (field: JiraField, value: string) => {
        const next = { ...values, [field]: value };
        const typed = tokenTyped || field === 'token';
        setValues(next);
        setTokenTyped(typed);
        if (saved !== null && !differs(saved, next, typed)) {
            backToSaved(saved);
        } else {
            editedRef.current = true;
            setErrors({ ...errors, [field]: null });
        }
    };

    /** « Annuler » : ne quitte pas la page, et le curseur reste où il était, sur le bouton grisé. */
    const cancel = () => {
        if (saved === null || savingRef.current !== null) {
            return;
        }
        setValues(valuesOf(saved));
        setTokenTyped(false);
        backToSaved(saved);
        setSaveFocus((count) => count + 1);
    };

    const send = async (): Promise<JiraOutcome> => {
        try {
            const result = await api.link({ site: values.site, email: values.email, token });
            const now = fieldsRef.current;
            if (result.status === 'linked') {
                const { connection } = result;
                linkedRef.current = true;
                // Un champ qui montre encore ce qui est parti prend ce qu'en garde le serveur, et
                // le jeton ses seize points ; ce qu'on a tapé entre-temps reste, un jeton vidé aussi.
                const tokenStays = now.tokenTyped && now.values.token !== token;
                const shown = {
                    site: now.values.site === values.site ? connection.site : now.values.site,
                    email: now.values.email === values.email ? connection.email : now.values.email,
                    token: tokenStays ? now.values.token : STORED_TOKEN,
                };
                const kept = differs(connection, shown, tokenStays);
                changedRef.current = kept;
                show(connection, true);
                setValues(shown);
                setTokenTyped(tokenStays);
                // La ligne d'état attend qu'on revienne à l'enregistré, et la page qu'on quitte le retient.
                setWithheld(kept);
                onLinked(connection);

                return 'linked';
            }
            // Le refus parle de ce qui est parti : si ce qui partirait a changé entre-temps, il ne
            // se dit pas, et le curseur reste où l'on tape, comme après un enregistrement sans réponse.
            if (
                now.values.site !== values.site ||
                now.values.email !== values.email ||
                typedToken(now.values, now.tokenTyped) !== token
            ) {
                return 'failed';
            }
            refuse(fieldErrorsOf(result.violations));
            setWithheld(true);
            setReserving(false);

            return 'refused';
        } catch {
            setGeneral(UNSAVED);

            return 'failed';
        }
    };

    const save = () => {
        if (!changed || savingRef.current !== null) {
            return;
        }
        setSending(true);
        setGeneral(null);
        savingRef.current = send().finally(() => {
            savingRef.current = null;
            setSending(false);
        });
    };

    useEffect(() => {
        changedRef.current = changed;
        fieldsRef.current = { values, tokenTyped };
        pendingRef.current = {
            settled: () => savingRef.current ?? Promise.resolve('none'),
            modified: () => changedRef.current,
            save,
            retain: (outcome) => {
                if (!changedRef.current) {
                    return false;
                }
                setLeaveAsked(true);
                if (outcome !== 'refused') {
                    setSaveFocus((count) => count + 1);
                }

                return true;
            },
        };

        return () => {
            pendingRef.current = null;
        };
    });

    const leaving = leaveAsked && changed;

    return (
        <SettingsSection
            id="reglages-jira"
            title="Jira"
            explanation="DayTrack y retrouve vos tickets et y envoie vos heures."
        >
            <form
                aria-label="Connexion à Jira"
                noValidate
                className="flex flex-col gap-4 rounded-3 border border-line bg-bg-raise px-6 py-5"
                onSubmit={(event) => {
                    event.preventDefault();
                    save();
                }}
            >
                <JiraFields
                    values={values}
                    errors={errors}
                    {...refs}
                    onTokenFocus={(event) => {
                        // Un collage remplace le jeton tout entier.
                        event.target.select();
                    }}
                    onTokenBlur={() => {
                        // Vidé, le champ ne dirait plus que l'ancien jeton reste.
                        if (tokenTyped && values.token === '') {
                            setValues({ ...values, token: STORED_TOKEN });
                            setTokenTyped(false);
                        }
                    }}
                    onChange={edit}
                />
                {general !== null && <GeneralError message={general} />}
                <div className={`flex items-center justify-between gap-4 ${leaving ? 'flex-wrap' : ''}`}>
                    <StatusLine
                        wide={leaving}
                        account={withheld ? null : account}
                        reserved={reserving ? (saved?.account ?? null) : null}
                        verified={verified}
                    />
                    {/* Toujours en place, comme la ligne d'état : le lecteur d'écran le lit quand il paraît. */}
                    <div ref={leaveRef} role="status" className={leaving ? 'basis-full scroll-mt-bar' : 'sr-only'}>
                        {leaving && (
                            <FieldWarning id={leaveId} warning="Enregistrez ou annulez vos modifications de Jira." />
                        )}
                    </div>
                    <div className="ml-auto flex flex-none gap-2">
                        {leaving && (
                            <Button aria-disabled={sending || undefined} onClick={cancel}>
                                Annuler
                            </Button>
                        )}
                        <Button
                            ref={saveRef}
                            type="submit"
                            variant="primary"
                            aria-disabled={!changed || undefined}
                            aria-describedby={leaving ? leaveId : undefined}
                            busy={sending}
                        >
                            Enregistrer
                        </Button>
                    </div>
                </div>
            </form>
        </SettingsSection>
    );
}

/**
 * La ligne d'état : une région role="status" toujours en place, que le lecteur d'écran
 * lit quand elle change. Chaque connexion vérifiée y entre de nouveau, et se redit, même
 * au même compte.
 *
 * Tant que Jira n'a pas dit si le jeton enregistré passe, la ligne du compte enregistré
 * garde sa place, invisible et muette : sa réponse ne fait pas bouger la page.
 */
function StatusLine({
    wide,
    account,
    reserved,
    verified,
}: {
    /** Seule sur sa ligne, au-dessus du message et des boutons : sans rien à dire, elle n'y prend pas de place. */
    wide: boolean;
    /** Le compte à dire ; null tant qu'il n'y a rien à dire. */
    account: string | null;
    /** Le compte dont la ligne garde la place ; null quand elle ne paraîtra pas. */
    reserved: string | null;
    verified: number;
}) {
    return (
        <div className={!wide ? 'grid min-w-0' : account !== null || reserved !== null ? 'grid basis-full' : 'sr-only'}>
            <p role="status" className="col-start-1 row-start-1 text-sm leading-(--lh) text-ink">
                {account !== null && <ConnectedText key={verified} account={account} />}
            </p>
            {account === null && reserved !== null && (
                <span aria-hidden="true" className="invisible col-start-1 row-start-1 text-sm leading-(--lh)">
                    <ConnectedText account={reserved} />
                </span>
            )}
        </div>
    );
}
