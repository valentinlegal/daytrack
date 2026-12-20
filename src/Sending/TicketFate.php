<?php

namespace App\Sending;

/**
 * Ce qui est arrivé à un ticket, d'après la relecture de Jira. Le navigateur le calcule aussi,
 * pour ses fenêtres (fateOf, assets/day/sendView.ts) : les cas de tests/cases/ticket-fates.json
 * éprouvent les deux calculs.
 */
enum TicketFate: string
{
    /** Jira a ses heures telles que la journée les dit ; retiré de la journée, il n'en a plus. */
    case Sent = 'sent';
    /** Cet essai n'y a rien laissé ; Jira peut garder les heures d'un envoi d'avant (DaySend::$sentAt). */
    case Absent = 'absent';
    /** Jira en a des heures, mais pas celles de la journée. */
    case Partial = 'partial';
    /** DayTrack n'a pas pu relire Jira : ses heures y sont peut-être. */
    case Unverified = 'unverified';
    /** Retiré de la journée, et Jira ne le trouve plus : il en garde peut-être des heures. */
    case Vanished = 'vanished';

    /**
     * @param ?int $inJira ce que la relecture a trouvé dans Jira, en minutes, quand elle l'a dit
     */
    public static function of(?TicketFailure $failure, ?int $inJira, bool $vanished): self
    {
        return match (true) {
            $vanished => self::Vanished,
            null === $failure => self::Sent,
            $failure->isUnverified() => self::Unverified,
            null !== $inJira && $inJira > 0 => self::Partial,
            default => self::Absent,
        };
    }
}
