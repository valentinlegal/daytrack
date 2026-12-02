import { useEffect, useRef, useState } from 'react';

import { Button } from '../components/Button';
import { GeneralError } from '../components/Field';
import { StackedLogo } from '../components/icons';
import { UNSAVED } from '../serverApi';
import { useSaveShortcut } from '../useSaveShortcut';
import type { JiraApi, JiraConnection } from './jiraApi';
import { ConnectedLine, fieldErrorsOf, JiraFields, NO_FIELD_ERRORS, useJiraForm } from './JiraFields';

/** Ce que dit la bienvenue quand l'essai n'a pas obtenu de réponse. */
const UNTESTED = "Le test n'a pas abouti. Réessayez.";

/**
 * La page de bienvenue : tant que Jira n'est pas relié, elle tient lieu d'écran Journée,
 * qui ne marche pas sans lui.
 *
 * « Tester la connexion » essaie les trois champs sans rien garder ; « Commencer » les
 * essaie aussi, puis les garde et ouvre la journée. Un refus se dit sous son champ, le
 * curseur y va, et rien de ce qui a été tapé ne se perd. Les champs restent modifiables
 * pendant que Jira répond : sa réponse vaut pour ce qui est parti. Un essai ou un refus ne
 * dit rien de champs qui ont changé entre-temps ; « Commencer » qui aboutit ouvre la
 * journée avec ce qui est parti.
 */
export function WelcomeScreen({ api, onLinked }: { api: JiraApi; onLinked: (connection: JiraConnection) => void }) {
    const { values, setValues, errors, setErrors, refs, refuse } = useJiraForm(
        () => ({ site: '', email: '', token: '' }),
        () => NO_FIELD_ERRORS,
    );
    const [general, setGeneral] = useState<string | null>(null);
    const [account, setAccount] = useState<string | null>(null);
    const [pending, setPending] = useState<'test' | 'link' | null>(null);
    // Un geste ne part qu'une fois : un double clic, une Entrée répétée attendent le premier.
    const pendingRef = useRef(false);
    // Ce que montrent les champs, relu par une réponse : on a pu y taper pendant qu'elle attendait.
    const shownRef = useRef(values);
    // Rien ne s'y enregistre sans « Commencer » : Ctrl/⌘+S n'y fait rien.
    useSaveShortcut();

    useEffect(() => {
        shownRef.current = values;
    });

    const form = () => ({ site: values.site, email: values.email, token: values.token === '' ? null : values.token });

    const run = async (gesture: 'test' | 'link') => {
        if (pendingRef.current) {
            return;
        }
        pendingRef.current = true;
        setPending(gesture);
        setGeneral(null);
        try {
            const result = gesture === 'test' ? await api.test(form()) : await api.link(form());
            if (result.status === 'linked') {
                onLinked(result.connection);

                return;
            }
            const shown = shownRef.current;
            if (shown.site !== values.site || shown.email !== values.email || shown.token !== values.token) {
                return;
            }
            if (result.status === 'connected') {
                setErrors(NO_FIELD_ERRORS);
                setAccount(result.account);
            } else {
                setAccount(null);
                refuse(fieldErrorsOf(result.violations));
            }
        } catch {
            setGeneral(gesture === 'test' ? UNTESTED : UNSAVED);
        } finally {
            pendingRef.current = false;
            setPending(null);
        }
    };

    return (
        <main className="flex min-h-screen items-center justify-center bg-bg-side py-7 text-ink">
            <section
                aria-labelledby="bienvenue"
                className="flex w-pop flex-col gap-5 rounded-3 border border-line bg-bg-raise p-7 shadow-1"
            >
                <div className="flex">
                    <StackedLogo />
                </div>
                <h1 id="bienvenue" className="mt-1 text-xl font-bold">
                    Bienvenue dans DayTrack
                </h1>
                <p className="-mt-2 text-lg leading-(--lh) text-ink-2">
                    {
                        "Notez votre temps au quart d'heure, ticket par ticket, puis envoyez-le sur Jira. Pour commencer, reliez DayTrack à votre compte Jira."
                    }
                </p>
                <form
                    aria-label="Connexion à Jira"
                    noValidate
                    className="mt-1 flex flex-col gap-4 border-t border-line pt-6"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void run('link');
                    }}
                >
                    <JiraFields
                        values={values}
                        errors={errors}
                        {...refs}
                        onChange={(field, value) => {
                            setValues({ ...values, [field]: value });
                            // Taper de nouveau efface le refus du champ, et l'essai d'avant ne
                            // dit plus rien de ce qui est tapé.
                            setErrors({ ...errors, [field]: null });
                            setAccount(null);
                        }}
                    />
                    {account !== null && (
                        <div className="-mt-1">
                            <ConnectedLine account={account} />
                        </div>
                    )}
                    {general !== null && <GeneralError message={general} />}
                    <div className="flex items-center gap-2">
                        <Button
                            busy={pending === 'test'}
                            aria-disabled={pending === 'link' || undefined}
                            onClick={() => {
                                void run('test');
                            }}
                        >
                            Tester la connexion
                        </Button>
                        <Button
                            type="submit"
                            variant="primary"
                            className="ml-auto"
                            busy={pending === 'link'}
                            aria-disabled={pending === 'test' || undefined}
                        >
                            Commencer
                        </Button>
                    </div>
                </form>
                <p className="-mt-1 text-sm leading-(--lh) text-ink-3">
                    {
                        "Le jeton est enregistré par DayTrack, sur la machine qui l'héberge. Vous pourrez modifier ces informations dans les réglages."
                    }
                </p>
            </section>
        </main>
    );
}
