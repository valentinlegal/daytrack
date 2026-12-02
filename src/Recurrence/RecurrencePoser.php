<?php

namespace App\Recurrence;

use App\Database\LockedTransaction;
use App\Day\Grid;
use App\Day\Quarter;
use App\Day\SlotContent;
use App\Day\UserCalendar;
use App\Entity\Day;
use App\Entity\Recurrence;
use App\Repository\DayRepository;
use App\Repository\DaySendRepository;
use App\Repository\RecurrenceRepository;
use App\Settings\UserSettings;
use Doctrine\ORM\EntityManagerInterface;

/**
 * Pose les récurrences le jour venu, et sur les jours venus sans que DayTrack ait été
 * ouvert : le seul endroit où elles s'écrivent d'elles-mêmes. Il passe avant toute lecture
 * ou écriture d'une journée et du calendrier, quel que soit le jour qu'on regarde.
 *
 * Chaque récurrence se pose quart d'heure par quart d'heure, sur les seuls créneaux libres
 * — ce qui est déjà saisi l'emporte —, les jours où sa fois se pose (posesOn). Un jour déjà
 * traité ne l'est plus jamais : ce qu'on y a effacé n'y revient pas. Un jour envoyé d'avance
 * l'a été par son envoi, pour toutes ses récurrences, même nées après lui
 * (DaySendRepository::closesToRecurrences). La prévision suit les mêmes règles
 * (RecurrenceForecast) : un jour à venir montre ce qui s'y écrira le jour venu.
 *
 * Rien à poser, rien n'est écrit, sans même prendre le verrou. Sous le verrou, deux onglets
 * qui passent minuit ensemble posent une seule fois : le second voit le premier. Une journée
 * écrite avance de version, et l'onglet qui ne l'a pas vue reçoit le refus habituel.
 */
final readonly class RecurrencePoser
{
    public function __construct(
        private EntityManagerInterface $entityManager,
        private LockedTransaction $transaction,
        private DayRepository $days,
        private DaySendRepository $sends,
        private RecurrenceRepository $recurrences,
        private UserCalendar $calendar,
        private UserSettings $settings,
    ) {
    }

    public function pose(): void
    {
        $today = $this->calendar->today();
        if ([] === $this->recurrences->due($today)) {
            return;
        }

        $advanced = $this->transaction->run($this->days, function () use ($today): array {
            $advanced = [];
            // Les journées nées ici ne sont pas encore écrites : la base ne les rendrait pas
            // à la récurrence suivante, qui en créerait une seconde.
            $born = [];
            foreach ($this->recurrences->due($today) as $recurrence) {
                // Lue sous le verrou : un autre onglet a pu la poser entre-temps.
                $this->entityManager->refresh($recurrence);
                foreach ($this->daysToPose($recurrence, $today) as $date) {
                    $key = $date->format('Y-m-d');
                    $day = $this->poseOn($recurrence, $date, $born);
                    if (null !== $day && !isset($born[$key]) && !isset($advanced[$key]) && $this->days->advance($date)) {
                        $advanced[$key] = $day;
                    }
                }
                $recurrence->posedUntil($today);
            }

            return $advanced;
        });

        // Avancée une fois posée, puis relue ici, non avant de poser comme pour un geste
        // (DayOpener::toChange) : relue en cours de lot, une journée perdrait ce que les
        // récurrences d'avant y ont posé, et une journée où rien ne se pose garde sa version.
        foreach ($advanced as $day) {
            $this->entityManager->refresh($day);
        }
    }

    /**
     * Ses jours pas encore traités où elle tombe, du lendemain de son dernier passage — ou de
     * son premier jour — jusqu'à aujourd'hui, ou jusqu'à sa fin : les autres, sa journée n'est
     * pas à lire.
     *
     * @return iterable<\DateTimeImmutable>
     */
    private function daysToPose(Recurrence $recurrence, \DateTimeImmutable $today): iterable
    {
        $date = max($recurrence->posedThrough->modify('+1 day'), $recurrence->firstDay);
        $last = null === $recurrence->until ? $today : min($today, $recurrence->until);
        for (; $date <= $last; $date = $date->modify('+1 day')) {
            if ($recurrence->fallsOn($date)) {
                yield $date;
            }
        }
    }

    /**
     * Sa fois de ce jour-là se pose — le jour venu, ou d'avance comme fois prévue
     * (RecurrenceForecast) — sur un jour qu'elle n'a pas encore traité : elle y tombe, le jour
     * est travaillé selon les réglages, ni mis à 0h00 ni fermé par un envoi, et la fois n'y est
     * pas sautée — détachée, effacée, ou retenue par un 0h00.
     *
     * @param ?Day $day la journée de ce jour-là, ou null s'il n'en a pas
     */
    public function posesOn(Recurrence $recurrence, ?Day $day, \DateTimeImmutable $date): bool
    {
        return $recurrence->fallsOn($date) && $this->settings->isWorkingDay($date) && $this->opensTo($day)
            && !$this->recurrences->isSkipped($recurrence, $date);
    }

    /**
     * La journée reçoit encore ses récurrences : ni mise à 0h00, ni fermée par un envoi. Un jour
     * sans journée les reçoit. Ce qu'en disent les réglages se juge à part (posesOn) : une fois
     * rendue par annuler attend qu'il redevienne travaillé (RecurrenceForecast::awaits).
     *
     * @param ?Day $day la journée de ce jour-là, ou null s'il n'en a pas
     */
    public function opensTo(?Day $day): bool
    {
        return null === $day || !$day->isDeclaredOff() && !$this->sends->closesToRecurrences($day);
    }

    /**
     * Les quarts d'heure que ces récurrences prennent sur une journée, chacune à son tour, parmi
     * ceux qu'elle laisse libres : ce qui est saisi l'emporte, et une fois ne prend pas le quart
     * d'heure d'une autre placée avant elle (Grid::withPlanned).
     *
     * @param list<Recurrence> $recurrences dans l'ordre où elles se posent
     *
     * @return array<int, Recurrence> par quart d'heure
     */
    public static function place(Grid $saved, array $recurrences): array
    {
        $byId = [];
        foreach ($recurrences as $recurrence) {
            $byId[$recurrence->id->toRfc4122()] = $recurrence;
        }
        $shown = $saved->withPlanned(array_values(array_map(
            static fn (Recurrence $recurrence): array => [$recurrence->content(), $recurrence->start, $recurrence->end, $recurrence->id->toRfc4122()],
            $byId,
        )));
        $placed = [];
        foreach (Quarter::between(Quarter::FIRST, Quarter::DAY_END) as $quarter) {
            $link = $shown->linkAt($quarter);
            if (null !== $link && null === $saved->contentAt($quarter)) {
                $placed[$quarter] = $byId[$link];
            }
        }

        return $placed;
    }

    /**
     * Sa fois s'écrit sur les quarts d'heure que la journée laisse libres (place). False si
     * aucun ne l'est.
     */
    public static function poseFree(Day $day, Recurrence $recurrence): bool
    {
        $placed = self::place($day->grid(), [$recurrence]);
        if ([] === $placed) {
            return false;
        }
        $day->change(array_map(static fn (Recurrence $recurrence): SlotContent => $recurrence->content(), $placed), $placed);

        return true;
    }

    /**
     * La journée où elle vient de poser, ou null si elle n'y a rien posé.
     *
     * @param array<string, Day> $born les journées nées pendant ce passage, par leur date
     */
    private function poseOn(Recurrence $recurrence, \DateTimeImmutable $date, array &$born): ?Day
    {
        $key = $date->format('Y-m-d');
        $found = $born[$key] ?? $this->days->findWithSlots($date);
        if (!$this->posesOn($recurrence, $found, $date)) {
            return null;
        }
        $day = $this->days->toFill($found, $date);
        if (null === $found) {
            $this->entityManager->persist($day);
            $born[$key] = $day;
        }

        return self::poseFree($day, $recurrence) ? $day : null;
    }
}
