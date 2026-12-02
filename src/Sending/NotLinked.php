<?php

namespace App\Sending;

use App\Api\ApiError;
use App\Api\Refusal;

/**
 * DayTrack n'est relié à aucun Jira : il n'y a nulle part où envoyer. L'écran ne
 * propose pas l'envoi avant la liaison, seul un appel direct le demande.
 */
final class NotLinked extends Refusal
{
    public function __construct()
    {
        parent::__construct(ApiError::Unlinked);
    }
}
