import { type RefObject, useEffect, useRef, useState } from 'react';

import { DayToggle } from '../components/DayToggle';
import { FieldError, GeneralError } from '../components/Field';
import { StepperInput } from '../components/Stepper';
import { WEEK, weekdayLetter, weekdayTitle, weekdayWord } from '../day/calendar';
import { duration } from '../day/format';
import { objectiveRefusal } from '../day/messages';
import { readObjective, stepObjective } from '../grid/objective';
import { objectiveOf, type Settings } from './settingsApi';
import { type EditorSnapshot, objectiveArea, type SettingsEditor } from './settingsEditor';
import { RowLabel, SettingsCard, SettingsRow, SettingsSection, Unread } from './SettingsSection';

/** Les champs des objectifs, vus de la page qui les porte. */
export interface ObjectiveField {
    /**
     * Enregistre ce qui est tapé et pas encore parti, ou ce qu'un enregistrement n'a pas
     * pu garder ; faux si une durée est refusée, le message sous la rangée.
     */
    readonly commit: () => boolean;
    /** Ramène le curseur au premier champ en erreur, que désigne le message. */
    readonly focus: () => void;
}

/** La section Journée : les jours travaillés, et l'objectif de chacun. Tout s'applique sans bouton. */
export function DaySection({
    editor,
    snapshot,
    pendingRef,
}: {
    editor: SettingsEditor;
    snapshot: EditorSnapshot;
    pendingRef: RefObject<ObjectiveField | null>;
}) {
    const settings = snapshot.settings;

    return (
        <SettingsSection id="reglages-journee" title="Journée" explanation="Ce qui vaut pour chaque nouvelle journée.">
            <SettingsCard>
                {settings === null ? (
                    snapshot.unread && <Unread />
                ) : (
                    <>
                        <SettingsRow stack>
                            <RowLabel
                                id="reglages-jours"
                                label="Jours travaillés"
                                helpId="reglages-jours-aide"
                                help="Sous chaque jour travaillé, son objectif, hors pauses. Pour une seule date, cliquez sur l'objectif au-dessus de la grille. Les autres jours ne sont jamais marqués incomplets."
                            />
                            <WorkingDays
                                editor={editor}
                                settings={settings}
                                errors={snapshot.errors}
                                pendingRef={pendingRef}
                            />
                        </SettingsRow>
                        {snapshot.errors.days !== undefined && (
                            <GeneralError message={snapshot.errors.days} className="pb-4" />
                        )}
                    </>
                )}
            </SettingsCard>
        </SettingsSection>
    );
}

/** Sous un jour : ce qu'on y tape, tant que ce n'est pas parti, et ce qui en est parti. */
interface Draft {
    /** Ce qu'on tape, tant que ce n'est pas parti ; null sinon. */
    readonly typed: string | null;
    /** La dernière durée partie : elle reste au champ si son enregistrement n'aboutit pas. */
    readonly sent: number | null;
    /** Ce que le champ refuse de garder, dit en le quittant. */
    readonly refusal: string | null;
}

const UNTOUCHED: Draft = { typed: null, sent: null, refusal: null };

/** Le champ d'un jour travaillé, tel qu'il se montre. */
interface DayField {
    readonly day: number;
    readonly draft: Draft;
    /** Ce que tient le serveur, qu'un autre onglet a pu changer. */
    readonly saved: number;
    /** La durée partie qui n'a pas pu s'enregistrer, ou null. */
    readonly stuck: number | null;
    readonly text: string;
    /** Le refus du champ, ou l'enregistrement qui n'a pas abouti. */
    readonly error: string | null;
}

/**
 * Les jours travaillés, et sous chacun son objectif habituel : la saisie et ↑ ↓ du pas à
 * pas, par quarts d'heure. ↑ et ↓ l'enregistrent aussitôt ; une durée tapée, en quittant
 * le champ ou par Entrée. Une durée refusée reste dans son champ, en erreur, le message
 * sous la rangée, comme un enregistrement qui n'aboutit pas. Un jour décoché n'a pas de
 * champ : son objectif l'attend, et il le retrouve recoché.
 */
function WorkingDays({
    editor,
    settings,
    errors,
    pendingRef,
}: {
    editor: SettingsEditor;
    settings: Settings;
    errors: EditorSnapshot['errors'];
    pendingRef: RefObject<ObjectiveField | null>;
}) {
    const [drafts, setDrafts] = useState<Readonly<Partial<Record<number, Draft>>>>({});
    const inputsRef = useRef(new Map<number, HTMLInputElement>());

    const fields = new Map<number, DayField>();
    for (const day of settings.workingDays) {
        const draft = drafts[day] ?? UNTOUCHED;
        const saved = objectiveOf(settings, day);
        const unsaved = errors[objectiveArea(day)] ?? null;
        const stuck = unsaved !== null ? draft.sent : null;
        fields.set(day, {
            day,
            draft,
            saved,
            stuck,
            text: draft.typed ?? duration(stuck ?? saved),
            error: draft.refusal ?? unsaved,
        });
    }
    // Deux champs refusés pour la même raison renvoient au même message.
    const messages = [...new Set([...fields.values()].flatMap((field) => (field.error === null ? [] : [field.error])))];
    const messageId = (message: string) => `reglages-objectif-refus-${String(messages.indexOf(message))}`;

    const update = (day: number, draft: Draft) => {
        setDrafts((current) => ({ ...current, [day]: draft }));
    };

    const save = (field: DayField, minutes: number) => {
        update(field.day, { typed: null, sent: minutes, refusal: null });
        if (minutes !== field.saved || field.stuck !== null) {
            editor.setHabitualObjective(field.day, minutes);
        }
    };

    /**
     * Enregistre ce qui est tapé sous ce jour, ou réessaie ce qui n'a pas abouti ; faux si la
     * durée est refusée. Rien d'autre ne part : un onglet resté ouvert ne renvoie jamais une
     * durée que les réglages ont quittée depuis.
     */
    const commit = (field: DayField): boolean => {
        if (field.draft.typed === null && field.stuck === null) {
            return true;
        }
        const reading = readObjective(field.text);
        if (reading.kind !== 'ok') {
            update(field.day, { ...field.draft, refusal: objectiveRefusal(reading) });

            return false;
        }
        save(field, reading.minutes);

        return true;
    };

    const focusFirst = (wanted: (field: DayField) => boolean) => {
        const field = [...fields.values()].find(wanted);
        if (field !== undefined) {
            inputsRef.current.get(field.day)?.focus();
        }
    };

    useEffect(() => {
        pendingRef.current = {
            commit: () => {
                const refused = [...fields.values()].filter((field) => !commit(field));
                if (refused.length > 0) {
                    focusFirst((field) => refused.includes(field));
                }

                return refused.length === 0;
            },
            focus: () => {
                focusFirst((field) => field.error !== null);
            },
        };

        return () => {
            pendingRef.current = null;
        };
    });

    return (
        <div className="flex w-full flex-col gap-2">
            <div role="group" aria-labelledby="reglages-jours" className="grid grid-cols-7 gap-1">
                {WEEK.map((day) => {
                    const worked = fields.has(day);

                    return (
                        <DayToggle
                            key={day}
                            stretch
                            letter={weekdayLetter(day)}
                            name={weekdayTitle(day)}
                            pressed={worked}
                            onClick={() => {
                                // Le jour oublie ce qu'on y tapait : recoché, il montre son objectif. Il
                                // garde la durée partie, à réessayer si son envoi n'aboutit pas.
                                update(day, { ...(drafts[day] ?? UNTOUCHED), typed: null, refusal: null });
                                editor.setWorkingDay(day, !worked);
                            }}
                        />
                    );
                })}
            </div>
            {fields.size > 0 && (
                <div role="group" aria-label="Objectif de chaque jour travaillé" className="grid grid-cols-7 gap-1">
                    {WEEK.map((day) => {
                        const field = fields.get(day);
                        if (field === undefined) {
                            return <span key={day} />;
                        }

                        return (
                            <StepperInput
                                key={day}
                                ref={(input) => {
                                    if (input === null) {
                                        inputsRef.current.delete(day);
                                    } else {
                                        inputsRef.current.set(day, input);
                                    }
                                }}
                                small
                                aria-label={`Objectif du ${weekdayWord(day)}`}
                                aria-describedby={[
                                    'reglages-jours-aide',
                                    field.error === null ? null : messageId(field.error),
                                ]
                                    .filter(Boolean)
                                    .join(' ')}
                                invalid={field.error !== null}
                                value={field.text}
                                // Une durée refusée part d'elle-même : 8h10 donne 8h00 ou 8h15.
                                onDecrease={() => {
                                    save(field, stepObjective(field.text, field.saved, -1));
                                }}
                                onIncrease={() => {
                                    save(field, stepObjective(field.text, field.saved, 1));
                                }}
                                onChange={(event) => {
                                    update(day, { ...field.draft, typed: event.target.value, refusal: null });
                                }}
                                onBlur={() => {
                                    commit(field);
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter' && !event.repeat) {
                                        event.preventDefault();
                                        commit(field);
                                    }
                                }}
                            />
                        );
                    })}
                </div>
            )}
            {messages.map((message) => (
                <FieldError key={message} id={messageId(message)} error={message} />
            ))}
        </div>
    );
}
