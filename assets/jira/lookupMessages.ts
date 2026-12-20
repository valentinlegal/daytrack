import type { Lookup } from './useTicketLookup';

/** Le refus d'un ticket que Jira ne connaît pas (src/Jira/TicketsExistInJira.php). */
export const TICKET_NOT_FOUND = "Ticket introuvable dans Jira. Vérifiez l'identifiant.";

/** L'avertissement d'un ticket que la saisie garde, et que Jira ne connaît plus. */
export const TICKET_GONE = "Jira ne trouve plus ce ticket. Ses heures seront refusées à l'envoi.";

/**
 * L'avertissement sous le champ d'un ticket que Jira ne peut pas vérifier : la saisie
 * passe quand même, et le ticket sera vérifié plus tard. Un ticket que la saisie garde
 * passe aussi quand Jira ne le connaît plus : l'envoi dira qu'il le refuse.
 */
export function lookupWarning(lookup: Lookup, kept = false): string | null {
    switch (lookup.status) {
        case 'not_found':
            return kept ? TICKET_GONE : null;
        case 'unreachable':
            return "Jira ne répond pas. Le ticket sera vérifié à l'envoi.";
        case 'refused':
        case 'missing_scope':
            return 'Impossible de vérifier ce ticket, Jira refuse le jeton enregistré.';
        default:
            return null;
    }
}
