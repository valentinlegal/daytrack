<?php

namespace App\Settings;

use App\Database\LockedTransaction;
use App\Day\UserCalendar;
use App\Repository\DayRepository;
use App\Repository\SettingsRepository;

/**
 * L'objectif habituel d'un jour de la semaine. Aujourd'hui et les journées à venir de ce
 * jour le suivent, même commencées : le changer un mardi, c'est souvent rattraper un oubli.
 * Seule une journée dont l'objectif a été choisi pour elle, dans la fenêtre Objectif du
 * jour, garde le sien. Une journée passée et saisie garde celui qu'elle avait ce jour-là.
 */
final readonly class HabitualObjectives
{
    public function __construct(
        private SettingsRepository $settings,
        private DayRepository $days,
        private UserCalendar $calendar,
        private LockedTransaction $transaction,
    ) {
    }

    /**
     * @return array{followed: list<\DateTimeImmutable>, kept: list<\DateTimeImmutable>} les journées enregistrées
     *                                                                                   qui l'ont suivi, et celles qui gardent le leur
     */
    public function set(int $isoDay, int $objective): array
    {
        return $this->transaction->run($this->settings, function () use ($isoDay, $objective): array {
            $this->settings->toChange()->setObjective($isoDay, $objective);

            return $this->days->followHabitual($isoDay, $objective, $this->calendar->today());
        });
    }
}
