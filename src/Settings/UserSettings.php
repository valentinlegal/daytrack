<?php

namespace App\Settings;

use App\Api\ApiError;
use App\Api\Refusal;
use App\Database\LockedTransaction;
use App\Entity\IssueType;
use App\Entity\Settings;
use App\Repository\IssueTypeRepository;
use App\Repository\JiraConnectionRepository;
use App\Repository\SettingsRepository;
use Symfony\Component\Uid\Uuid;

/**
 * Les réglages de DayTrack enregistrés par le serveur : l'objectif habituel de chaque jour
 * de la semaine, les jours travaillés et la teinte de chaque type de ticket. Le thème, lui,
 * se choisit par navigateur et n'arrive jamais ici.
 *
 * Lire n'écrit rien : tant qu'aucun réglage n'a changé, les valeurs par défaut valent
 * sans ligne dans la base. Chaque écriture ne touche que ce qu'elle nomme, si bien
 * qu'un onglet resté ouvert ne défait pas ce qu'un autre a réglé entre-temps.
 */
final readonly class UserSettings
{
    public function __construct(
        private SettingsRepository $settings,
        private IssueTypeRepository $types,
        private JiraConnectionRepository $connections,
        private LockedTransaction $transaction,
    ) {
    }

    /** L'objectif habituel du jour de la semaine de cette date, que suit une journée qui n'a pas choisi le sien. */
    public function habitualObjective(\DateTimeImmutable $date): int
    {
        return self::objectiveOn($this->objectives(), $date);
    }

    /**
     * @return list<int> du lundi au dimanche, en minutes
     */
    public function objectives(): array
    {
        return $this->settings->current()->objectives ?? Settings::DEFAULT_OBJECTIVES;
    }

    /**
     * La même lecture, pour qui a déjà lu les objectifs et parcourt plusieurs jours.
     *
     * @param list<int> $objectives
     */
    public static function objectiveOn(array $objectives, \DateTimeImmutable $date): int
    {
        return $objectives[(int) $date->format('N') - 1];
    }

    /**
     * @return list<int> en jours de la semaine ISO, du lundi (1) au dimanche (7)
     */
    public function workingDays(): array
    {
        return $this->settings->current()->workingDays ?? Settings::DEFAULT_WORKING_DAYS;
    }

    /**
     * Le jour est travaillé selon les réglages d'aujourd'hui, même passé : cocher le
     * samedi vaut pour tous les samedis, les anciens compris.
     */
    public function isWorkingDay(\DateTimeImmutable $date): bool
    {
        return self::worksOn($this->workingDays(), $date);
    }

    /**
     * La même règle, pour qui a déjà lu les jours travaillés et parcourt plusieurs jours.
     *
     * @param list<int> $workingDays
     */
    public static function worksOn(array $workingDays, \DateTimeImmutable $date): bool
    {
        return \in_array((int) $date->format('N'), $workingDays, true);
    }

    public function setWorkingDay(int $isoDay, bool $worked): void
    {
        $this->transaction->run($this->settings, function () use ($isoDay, $worked): void {
            $this->settings->toChange()->work($isoDay, $worked);
        });
    }

    /**
     * Change la teinte d'un type.
     *
     * @throws Refusal il n'existe plus
     */
    public function recolor(Uuid $id, Tint $color): void
    {
        $this->transaction->run($this->types, function () use ($id, $color): void {
            $type = $this->types->byId($id) ?? throw new Refusal(ApiError::NotFound);
            $type->color = $color;
        });
    }

    /**
     * @return array{objectives: list<int>, workingDays: list<int>, issueTypes: list<array{id: string, name: string, color: string}>}
     */
    public function toArray(): array
    {
        return [
            'objectives' => $this->objectives(),
            'workingDays' => $this->workingDays(),
            'issueTypes' => array_map(
                static fn (IssueType $type): array => $type->toArray(),
                $this->types->encountered($this->connections->current()?->instance),
            ),
        ];
    }
}
