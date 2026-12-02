<?php

namespace App\Day;

use App\Api\ApiError;
use App\Api\Refusal;

/**
 * Un objectif posé sur un jour que les réglages ne travaillent pas : il n'en a pas.
 * L'écran n'en propose pas, seul un onglet resté ouvert sur l'ancien réglage l'envoie.
 */
final class NonWorkingDay extends Refusal
{
    public function __construct()
    {
        parent::__construct(ApiError::Invalid, 'objective', 'Ce jour n\'est pas travaillé : il n\'a pas d\'objectif.');
    }
}
