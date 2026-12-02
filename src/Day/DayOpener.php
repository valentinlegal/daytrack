<?php

namespace App\Day;

use App\Entity\Day;
use App\Entity\Recurrence;
use App\Recurrence\RecurrenceForecast;
use App\Repository\DayRepository;
use App\Repository\RecurrenceRepository;
use Doctrine\ORM\EntityManagerInterface;

/**
 * Ouvre une journée pour y écrire, sous le verrou (LockedTransaction) : un geste de la grille
 * (DayWriter) et l'envoi sur Jira (DaySender) la relisent, la refusent à l'onglet en retard et
 * la font changer d'une seule façon.
 *
 * Le poseur des récurrences écrit en lot, à part (RecurrencePoser) : il ne partage que la
 * naissance (DayRepository::toFill).
 */
final readonly class DayOpener
{
    public function __construct(
        private EntityManagerInterface $entityManager,
        private DayRepository $days,
        private RecurrenceRepository $recurrences,
        private RecurrenceForecast $forecast,
    ) {
    }

    /**
     * La journée que l'onglet a vue en version $version — null si elle n'a pas de ligne —, et
     * ses fois prévues, par quart d'heure.
     *
     * @return array{?Day, array<int, Recurrence>}
     *
     * @throws StaleDay elle a changé depuis, dans un autre onglet
     */
    public function open(\DateTimeImmutable $date, int $version): array
    {
        $day = $this->reread($date);
        // Ce que l'onglet a vu : la journée, ses fois prévues et ses liens qui n'y vont plus,
        // que la version dit aussi.
        $planned = $this->forecast->on($day, $date);
        if (DayVersion::of($day, $planned) !== $version) {
            throw new StaleDay();
        }

        return [$day, $planned];
    }

    /**
     * La journée telle que la base la tient, ou null si elle n'a pas de ligne. Sous le verrou,
     * deux écritures simultanées passent l'une après l'autre, et la seconde voit la première.
     */
    public function reread(\DateTimeImmutable $date): ?Day
    {
        $day = $this->days->findWithSlots($date);
        if (null !== $day) {
            // Chargée plus tôt dans la requête, elle n'a pas forcément sa dernière version.
            $this->entityManager->refresh($day);
        }
        // Les récurrences aussi : ce que la journée prévoit, les flèches qu'elle montre et un
        // créneau pris (ClashGuard) se jugent sur leurs fins du moment.
        $this->recurrences->refreshAll();

        return $day;
    }

    /**
     * La journée qui va changer, prête à se remplir (DayRepository::toFill) : déjà là, sa version
     * avance, et l'onglet qui ne l'a pas vue reçoit le refus habituel ; sinon elle naît, à
     * persister.
     */
    public function toChange(?Day $day, \DateTimeImmutable $date): Day
    {
        if (null !== $day) {
            $this->days->advance($date);
            // La version vient d'avancer dans la base, pas dans l'objet déjà chargé.
            $this->entityManager->refresh($day);
        }

        return $this->days->toFill($day, $date);
    }
}
