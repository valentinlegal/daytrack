<?php

namespace App\Jira;

use App\Api\ApiError;
use App\Api\Refusal;

/**
 * Une connexion que DayTrack ne garde pas, sous le champ qu'elle concerne : le jeton, ou
 * l'adresse quand Jira n'y répond pas. Le message ne dit jamais le jeton.
 */
final class JiraConnectionRefused extends Refusal
{
    private function __construct(string $field, string $message)
    {
        parent::__construct(ApiError::Invalid, $field, $message);
    }

    /** Aucun jeton tapé, et aucun d'enregistré à reprendre : DayTrack n'appelle pas Jira. */
    public static function tokenMissing(): self
    {
        return new self('token', 'Indiquez votre jeton d\'API.');
    }

    /**
     * Aucun jeton tapé, et l'adresse n'est ni celle d'Atlassian ni celle d'avant : le jeton
     * enregistré n'y part pas, et DayTrack n'appelle pas Jira.
     */
    public static function tokenStaysHome(): self
    {
        return new self('token', 'Pour une adresse qui n\'est pas celle d\'Atlassian, collez de nouveau le jeton.');
    }

    /**
     * @param bool $savedToken le jeton refusé est celui qui est enregistré, repris pour le même compte
     */
    public static function by(JiraFailure $failure, bool $savedToken): self
    {
        return match ($failure) {
            JiraFailure::Refused => $savedToken
                ? new self('token', 'Jira refuse le jeton enregistré, il a sans doute expiré. Créez-en un nouveau, puis collez-le ici.')
                : new self('token', 'Jira refuse cette adresse e-mail ou ce jeton. Vérifiez-les, ou créez un nouveau jeton.'),
            JiraFailure::MissingScope => new self('token', \sprintf('Il manque à ce jeton un périmètre dont DayTrack a besoin. Créez-en un nouveau avec %s.', self::listed(JiraClient::SCOPES))),
            JiraFailure::Unreachable, JiraFailure::NotFound => new self('site', 'Jira ne répond pas à cette adresse. Vérifiez-la.'),
        };
    }

    /**
     * « a, b et c ».
     *
     * @param non-empty-list<string> $items
     */
    private static function listed(array $items): string
    {
        $last = array_pop($items);

        return [] === $items ? $last : implode(', ', $items).' et '.$last;
    }
}
