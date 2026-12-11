<?php

namespace App\Api\Input;

/**
 * L'objectif habituel d'un jour de la semaine, en minutes : mêmes bornes que celui d'un
 * jour précis. Le jour est dans l'adresse.
 */
final readonly class HabitualObjectiveInput
{
    public function __construct(
        #[ObjectiveMinutes]
        public int $objective,
    ) {
    }
}
