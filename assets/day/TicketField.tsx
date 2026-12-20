import { type KeyboardEvent, type Ref, type RefObject, useEffect } from 'react';

import { Field, type FieldProps } from '../components/Field';
import { typedTicket } from '../grid/entry';
import { normalizeTicket } from '../grid/grid';
import { lookupWarning } from '../jira/lookupMessages';
import { type Lookup, NO_CHECK, type TicketCheck, useTicketLookup } from '../jira/useTicketLookup';
import { saveOnEnter } from '../useSaveShortcut';
import { rewrite } from './rewrite';
import { ticketError } from './ticketSave';

/** Ce que Jira sait du ticket tapé dans un champ Ticket, et ce qu'en doit savoir l'enregistrement. */
interface TicketFieldState {
    readonly lookup: Lookup;
    readonly check: TicketCheck;
    /** Le ticket tapé est celui que la saisie porte déjà. */
    readonly kept: boolean;
}

/**
 * Ce que Jira dit du ticket tapé, et ce qu'enregistrer en doit savoir (ticketSave.ts). Le
 * crochet qui enregistre le lit dans `checkRef` : un autre geste qui quitte la fenêtre
 * n'enregistre rien que Jira ait refusé, et attend sa réponse.
 *
 * @param kept le ticket que la saisie porte déjà (keptTicket) ; vide pour une saisie neuve.
 *             Le garder s'enregistre sans attendre Jira, même s'il ne le connaît plus, comme
 *             une saisie déjà faite : un avertissement le dit, et l'envoi dira ce que Jira refuse.
 */
export function useTicketField(typed: string, kept: string, checkRef: RefObject<TicketCheck>): TicketFieldState {
    const { lookup, check } = useTicketLookup(typed);
    const unchanged = normalizeTicket(typed) === normalizeTicket(kept);
    const checked = unchanged ? NO_CHECK : check;
    useEffect(() => {
        checkRef.current = checked;
    });
    useEffect(
        () => () => {
            checkRef.current = NO_CHECK;
        },
        [checkRef],
    );

    return { lookup, check: checked, kept: unchanged };
}

/**
 * Une Entrée tenue sur ce qui prend le curseur une fois le formulaire enregistré — le + de
 * l'en-tête, la carte d'un favori — ne l'active qu'une fois : ses répétitions rouvriraient
 * un formulaire vide, ou recopieraient le favori.
 */
export function ignoreHeldEnter(event: KeyboardEvent): void {
    if (event.key === 'Enter' && event.repeat) {
        event.preventDefault();
    }
}

interface TicketFieldProps extends Omit<
    FieldProps,
    'value' | 'onChange' | 'onBlur' | 'onKeyDown' | 'error' | 'warning' | 'mono'
> {
    readonly ref?: Ref<HTMLInputElement>;
    readonly field: TicketFieldState;
    readonly value: string;
    /** Le refus d'un enregistrement ou d'une forme ; null sinon. */
    readonly refusal: string | null;
    /** Le ticket tapé, récrit : majuscules, sans espaces, l'identifiant d'une adresse collée. */
    readonly onTicket: (ticket: string) => void;
    /** On quitte le champ : sa forme se juge (shapeRefusal). */
    readonly onLeave: () => void;
    /** Entrée : enregistrer. */
    readonly onEnter: () => void;
}

/**
 * Le champ Ticket de la fenêtre de ticket et du formulaire d'ajout d'un favori. Le ticket
 * se récrit pendant la frappe sans déplacer le curseur, sa forme se juge quand on quitte le
 * champ, un ticket que Jira ne connaît pas se dit dessous, et ce qui empêche de le vérifier
 * aussi, sans le refuser, comme un ticket gardé que Jira ne connaît plus.
 */
export function TicketField({ ref, field, value, refusal, onTicket, onLeave, onEnter, ...props }: TicketFieldProps) {
    return (
        <Field
            ref={ref}
            mono
            value={value}
            error={ticketError(refusal, field.check)}
            warning={lookupWarning(field.lookup, field.kept)}
            onChange={(event) => {
                onTicket(rewrite(event.target, typedTicket));
            }}
            onBlur={onLeave}
            onKeyDown={saveOnEnter(onEnter)}
            {...props}
        />
    );
}
