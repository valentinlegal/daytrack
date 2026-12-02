<?php

namespace App\Recurrence;

use App\Entity\Recurrence;
use App\Entity\RecurrenceSkip;
use App\Repository\DaySendRepository;
use App\Repository\RecurrenceRepository;

/**
 * Deux récurrences qui voudraient le même créneau : leurs heures se croisent, et elles
 * tombent un même jour, chacune entre son premier jour et sa fin. Jamais deux tickets sur
 * un créneau : la seconde se refuse avant de s'enregistrer. Seuls comptent les jours qui
 * peuvent encore recevoir quelque chose — après aujourd'hui, pour le serveur — : un jour
 * déjà venu ne reçoit jamais rien après coup.
 *
 * Une fois détachée ou effacée « cette fois seulement » ne prend plus son créneau : seules
 * comptent les fois qui se poseraient encore. La même phase, plus loin, le prend toujours. Un
 * jour à venir déjà envoyé ne reçoit plus aucune récurrence (DaySendRepository::closedAfter) :
 * il compte comme une fois sautée pour toutes.
 *
 * Entre deux rythmes à la semaine, la recherche est exacte : leurs semaines se répètent
 * ensemble au bout du plus petit commun multiple de leurs « une semaine sur n », douze
 * semaines au plus. Avec un rythme mensuel, elle parcourt ses seules fois, mois par mois,
 * sur 28 ans au plus — le cycle des jours de la semaine d'un siècle. Ces bornes se comptent
 * après la dernière fois sautée. Si deux récurrences se croisaient malgré tout plus loin, la
 * plus ancienne se poserait, l'autre céderait : un quart d'heure n'a jamais qu'un contenu.
 *
 * Ce qu'il faut savoir pour en juger — le jour après lequel ils comptent, les fois sautées,
 * les jours fermés — se lit une fois par geste (after), et chaque recherche le suit. Seul un
 * jour qu'un envoi rouvre juge le sien, sur ce qu'en sait le geste (SendClosure).
 *
 * Le navigateur fait la même recherche (assets/grid/recurrence.ts, firstClash), sur les
 * cas de tests/cases/recurrences.json : la fenêtre annonce le refus, le serveur le décide.
 */
final readonly class RecurrenceClash
{
    public const int MONTHLY_YEARS = 28;

    /**
     * @param ?\DateTimeImmutable         $after   seuls comptent les jours après lui, s'il est donné
     * @param array<string, list<string>> $skipped les fois sautées de chacune, par identifiant, « AAAA-MM-JJ »
     * @param list<string>                $closed  les jours qu'un envoi ferme à toutes, « AAAA-MM-JJ »
     */
    public function __construct(
        public ?\DateTimeImmutable $after = null,
        public array $skipped = [],
        public array $closed = [],
    ) {
    }

    /**
     * Ce qu'il faut savoir pour juger un créneau après aujourd'hui : les fois détachées ou
     * effacées (RecurrenceRepository::skippedAfter), et les jours qu'un envoi ferme
     * (DaySendRepository::closedAfter). Lu une fois par geste, avant qu'il saute ou rende une
     * fois : la base ne les verrait pas encore.
     */
    public static function after(\DateTimeImmutable $today, RecurrenceRepository $recurrences, DaySendRepository $sends): self
    {
        return new self($today, $recurrences->skippedAfter($today), $sends->closedAfter($today));
    }

    /**
     * Les fois sautées qu'elle reprend d'une autre, pas encore écrites : détachées ou effacées,
     * après $after. Retenues par un 0h00, elles gardent leur créneau.
     *
     * @param list<RecurrenceSkip> $skips
     */
    public function withSkipped(Recurrence $recurrence, array $skips): self
    {
        $skipped = $this->skipped;
        foreach ($skips as $skip) {
            $day = $skip->date->format('Y-m-d');
            if (!$skip->held && (null === $this->after || $day > $this->after->format('Y-m-d'))) {
                $skipped[$recurrence->id->toRfc4122()][] = $day;
            }
        }

        return new self($this->after, $skipped, $this->closed);
    }

    /**
     * Elles veulent le même créneau ce jour-là : leurs heures se croisent, et chacune y prend sa
     * fois (takes). La seule définition du conflit, que toutes les recherches suivent. Le jour
     * est celui que l'appelant juge : $after n'y compte pas.
     */
    public function meet(Recurrence $a, Recurrence $b, \DateTimeImmutable $day): bool
    {
        return $a->overlaps($b) && $this->takes($a, $day) && $this->takes($b, $day);
    }

    /**
     * La première date où elles tombent toutes les deux au même créneau, ou null.
     */
    public function first(Recurrence $a, Recurrence $b): ?\DateTimeImmutable
    {
        if (!$a->overlaps($b)) {
            return null;
        }
        $from = max($a->firstDay, $b->firstDay, ...(null === $this->after ? [] : [$this->after->modify('+1 day')]));
        $to = null === $a->until ? $b->until : (null === $b->until ? $a->until : min($a->until, $b->until));
        [$aRhythm, $bRhythm] = [$a->rhythm(), $b->rhythm()];
        // Les bornes se comptent après la dernière fois sautée : avant elle, chaque jour se juge.
        $last = max(['', ...($this->skipped[$a->id->toRfc4122()] ?? []), ...($this->skipped[$b->id->toRfc4122()] ?? []), ...$this->closed]);
        $base = '' === $last || $last < $from->format('Y-m-d') ? $from : max($from, new \DateTimeImmutable($last, $from->getTimezone())->modify('+1 day'));

        if ($aRhythm->isMonthly() || $bRhythm->isMonthly()) {
            $rhythm = ($aRhythm->isMonthly() ? $a : $b)->rhythm();
            $limit = $base->modify(\sprintf('+%d years', self::MONTHLY_YEARS));
            $to = null === $to || $to > $limit ? $limit : $to;
            for ($month = $from->modify('first day of this month'); $month <= $to; $month = $month->modify('first day of next month')) {
                $day = $rhythm->dayIn((int) $month->format('Y'), (int) $month->format('n'));
                if (null !== $day && $day >= $from && $day <= $to && $this->meet($a, $b, $day)) {
                    return $day;
                }
            }

            return null;
        }

        $weeks = self::lcm($aRhythm->everyWeeks, $bRhythm->everyWeeks);
        // Une semaine de plus : la première, entamée, n'a pas ses jours d'avant le départ.
        $limit = $base->modify(\sprintf('+%d days', 7 * ($weeks + 1) - 1));
        $to = null === $to || $to > $limit ? $limit : $to;
        for ($day = $from; $day <= $to; $day = $day->modify('+1 day')) {
            if ($this->meet($a, $b, $day)) {
                return $day;
            }
        }

        return null;
    }

    /**
     * Parmi les autres, celle qui prend le créneau le plus tôt — la plus ancienne, à date égale
     * (Recurrence::olderFirst) —, et ce jour-là ; null si le créneau est libre.
     *
     * @param iterable<Recurrence> $others
     *
     * @return ?array{Recurrence, \DateTimeImmutable}
     */
    public function earliest(Recurrence $candidate, iterable $others): ?array
    {
        $found = null;
        foreach ($others as $other) {
            if ($other === $candidate) {
                continue;
            }
            $day = $this->first($candidate, $other);
            if (null === $day) {
                continue;
            }
            $sooner = null === $found
                || $day->format('Y-m-d') < $found[1]->format('Y-m-d')
                || ($day->format('Y-m-d') === $found[1]->format('Y-m-d') && Recurrence::olderFirst($other, $found[0]) < 0);
            if ($sooner) {
                $found = [$other, $day];
            }
        }

        return $found;
    }

    /**
     * Sa fois de ce jour-là est sautée, et une autre en a pris le créneau depuis : rendue, elle
     * la rejoindrait ce jour-là, alors que rien ne les croisait jusque-là. Rendre la fois les
     * mènerait l'une sur l'autre. Deux récurrences nées avant ce refus, qui se croisaient déjà,
     * n'y gagnent rien de plus : la plus ancienne se pose, l'autre cède. Null quand sa fois n'y
     * est pas sautée, ou que le créneau est libre.
     *
     * @param iterable<Recurrence> $others
     */
    public function takenWhileSkipped(Recurrence $recurrence, iterable $others, \DateTimeImmutable $date): ?Recurrence
    {
        $id = $recurrence->id->toRfc4122();
        if (!\in_array($date->format('Y-m-d'), $this->skipped[$id] ?? [], true)) {
            return null;
        }
        $returned = new self($this->after, [$id => array_values(array_diff($this->skipped[$id], [$date->format('Y-m-d')]))] + $this->skipped, $this->closed);
        foreach ($others as $other) {
            if ($other !== $recurrence && $returned->meet($recurrence, $other, $date) && null === $this->first($recurrence, $other)) {
                return $other;
            }
        }

        return null;
    }

    /**
     * Elle prend son créneau ce jour-là : elle y tombe, sa fois n'y est ni détachée ni effacée, et
     * aucun envoi ne le ferme. Les réglages et un 0h00 n'y changent rien : une fois retenue garde
     * son créneau, que le jour redevenu travaillé ou rendu à un objectif lui rendrait.
     */
    private function takes(Recurrence $recurrence, \DateTimeImmutable $day): bool
    {
        $key = $day->format('Y-m-d');

        return $recurrence->fallsOn($day) && !\in_array($key, $this->skipped[$recurrence->id->toRfc4122()] ?? [], true) && !\in_array($key, $this->closed, true);
    }

    private static function lcm(int $a, int $b): int
    {
        [$x, $y] = [$a, $b];
        while (0 !== $y) {
            [$x, $y] = [$y, $x % $y];
        }

        return intdiv($a * $b, $x);
    }
}
