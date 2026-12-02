<?php

namespace App\Sending;

use App\Api\ApiError;
use App\Api\Refusal;

/**
 * Un envoi de cette journée est déjà en cours, parti d'un autre onglet : le second
 * n'écrit rien, il attend le résultat du premier.
 */
final class AlreadySending extends Refusal
{
    public function __construct()
    {
        parent::__construct(ApiError::Sending);
    }
}
