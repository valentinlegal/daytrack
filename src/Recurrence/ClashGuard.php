<?php

namespace App\Recurrence;

use App\Day\StaleDay;
use App\Day\UserCalendar;
use App\Entity\Recurrence;
use App\Entity\RecurrenceSkip;
use App\Repository\DaySendRepository;
use App\Repository\RecurrenceRepository;

/**
 * Jamais deux récurrences sur un créneau : un geste qui en mènerait une sur le créneau qu'une
 * autre prend un même jour après aujourd'hui se refuse, sans rien écrire (RecurrenceClash).
 * Jugé sous le verrou de l'écriture (DayWriter), sur toutes les récurrences telles que le geste
 * les laisse : deux onglets qui en créent une chacun au même instant passent l'un après
 * l'autre, et le second voit la première.
 */
final readonly class ClashGuard
{
    public function __construct(
        private RecurrenceRepository $recurrences,
        private DaySendRepository $sends,
        private UserCalendar $calendar,
    ) {
    }

    /**
     * Celle que la fenêtre crée, ou prolonge, se refuse si une autre y revient un même jour.
     *
     * @param list<RecurrenceSkip> $carried les fois sautées qu'elle reprend d'une autre, pas encore écrites
     *
     * @throws RecurrenceRefused
     */
    public function assertFree(Recurrence $candidate, array $carried = []): void
    {
        $taken = $this->clash()->withSkipped($candidate, $carried)->earliest($candidate, $this->recurrences->findAll());
        if (null !== $taken) {
            throw RecurrenceRefused::taken($taken[0]);
        }
    }

    /**
     * Annuler ou rétablir ne ramène aucune récurrence sur un créneau qu'une autre a pris depuis :
     * ni une fin rendue qui la prolonge, ni, sur un jour à venir, une fois sautée « cette fois
     * seulement » qu'il relie, dont le saut avait libéré le créneau. Le geste se refuse comme sur
     * des créneaux changés ailleurs, sans rien écrire. Il ne fait que rendre des fins et des
     * liens : les fois sautées qu'une coupe a reprises sont écrites depuis elle, et la base les
     * lit (assertFree, $carried).
     *
     * @param list<Recurrence>       $prolonged celles qu'une fin rendue prolonge
     * @param array<int, Recurrence> $relinks   la récurrence de chaque quart d'heure qu'il relie ce jour-là
     *
     * @throws StaleDay
     */
    public function assertReturnFree(\DateTimeImmutable $date, array $prolonged, array $relinks): void
    {
        $relinked = [];
        // Un jour déjà venu ne reçoit plus rien d'aucune : rien n'y est à juger.
        foreach ($date > $this->calendar->today() ? $relinks : [] as $recurrence) {
            $relinked[$recurrence->id->toRfc4122()] = $recurrence;
        }
        if ([] === $prolonged && [] === $relinked) {
            return;
        }
        $clash = $this->clash();
        $all = $this->recurrences->findAll();
        foreach ($prolonged as $recurrence) {
            if (null !== $clash->earliest($recurrence, $all)) {
                throw new StaleDay();
            }
        }
        foreach ($relinked as $recurrence) {
            if (null !== $clash->takenWhileSkipped($recurrence, $all, $date)) {
                throw new StaleDay();
            }
        }
    }

    private function clash(): RecurrenceClash
    {
        return RecurrenceClash::after($this->calendar->today(), $this->recurrences, $this->sends);
    }
}
