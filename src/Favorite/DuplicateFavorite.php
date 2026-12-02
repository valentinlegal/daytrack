<?php

namespace App\Favorite;

use App\Api\ApiError;
use App\Api\Refusal;

/**
 * Le ticket est déjà dans les favoris : ajouté entre-temps dans un autre onglet, ou
 * deux fois de suite. Le même refus que celui de la validation, sous le champ.
 */
final class DuplicateFavorite extends Refusal
{
    public function __construct(string $ticket)
    {
        parent::__construct(ApiError::Invalid, 'ticket', strtr(NotAlreadyFavorite::MESSAGE, ['{{ ticket }}' => $ticket]));
    }
}
