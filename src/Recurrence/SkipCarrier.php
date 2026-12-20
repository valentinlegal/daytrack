<?php

namespace App\Recurrence;

use App\Entity\Recurrence;
use App\Entity\RecurrenceSkip;
use App\Repository\RecurrenceRepository;
use Doctrine\ORM\EntityManagerInterface;

/**
 * D'une récurrence coupée et de celle qui la continue, une seule est là à la fois : les fois
 * effacées, détachées ou retenues se notent sur elle. Quand l'autre reprend sa place —
 * annuler ou rétablir une coupe ou un collage, retirer une collée —, elles la suivent : une fois
 * effacée ou déplacée entre-temps, un autre jour, reste comme on l'a laissée, et une fois rendue
 * entre-temps l'est encore.
 *
 * Seules comptent les fois d'après le jour du geste, qui règle la sienne (DayWriter).
 */
final readonly class SkipCarrier
{
    public function __construct(
        private RecurrenceRepository $recurrences,
        private EntityManagerInterface $entityManager,
    ) {
    }

    /**
     * Annuler ou rétablir vient de rendre ces fins : celles d'une coupe, l'ancienne et la nouvelle,
     * ou celle d'une collée, que sa coupée attend. Écrit aussitôt : un créneau pris se juge
     * ensuite sur les fois sautées de la base (ClashGuard).
     *
     * @param list<UntilRewind>         $rewinds
     * @param array<string, Recurrence> $read    les récurrences de $rewinds, leurs fins rendues
     */
    public function afterRewind(array $rewinds, array $read, \DateTimeImmutable $date): void
    {
        usort($rewinds, static fn (UntilRewind $a, UntilRewind $b): int => $a->recurrence->compare($b->recurrence));
        $last = array_pop($rewinds);
        if (null === $last) {
            return;
        }
        $newer = $read[$last->recurrence->toRfc4122()];
        // Ni retirée ni revenue, sa fin seule a bougé : elle garde ses fois sautées.
        if (!$newer->isWithdrawn() && $last->from?->format('Y-m-d') !== $newer->withdrawnUntil()->format('Y-m-d')) {
            return;
        }
        $previous = array_pop($rewinds);
        if (null === $previous) {
            $this->afterMove($newer, $last->from, $date);
        } else {
            $older = $read[$previous->recurrence->toRfc4122()];
            $wasThere = null === $previous->from || $previous->from >= $newer->firstDay;
            // Restée là d'un bout à l'autre, elle n'a pas cédé sa place : un autre appelant que la page.
            if (!$wasThere || !$older->reaches($newer->firstDay)) {
                $this->carry($older, $newer, $newer->isWithdrawn() ? $last->from : $previous->from, $date);
            }
            $this->afterWithdrawal($older, $previous->from, $date);
        }
        $this->entityManager->flush();
    }

    /**
     * Cette récurrence vient d'être retirée, effacée ou remplacée le jour même où elle est née :
     * collée, sa coupée peut revenir sans elle.
     *
     * @param ?\DateTimeImmutable $before la fin qu'elle avait
     */
    public function afterWithdrawal(Recurrence $recurrence, ?\DateTimeImmutable $before, \DateTimeImmutable $date): void
    {
        if ($recurrence->isWithdrawn()) {
            $this->afterMove($recurrence, $before, $date);
        }
    }

    /**
     * Une collée retirée, ou revenue. Finie, sa coupée a pu revenir depuis par la fenêtre : chacune
     * garde alors les siennes.
     */
    private function afterMove(Recurrence $pasted, ?\DateTimeImmutable $before, \DateTimeImmutable $date): void
    {
        $source = $this->recurrences->sourceOf($pasted);
        if (null !== $source && !$source->reaches($pasted->firstDay)) {
            // La fin de la coupée ne dit pas jusqu'où elle allait : sa coupe est un autre geste.
            $this->carry($source, $pasted, $pasted->isWithdrawn() ? $before : null, $date);
        }
    }

    /**
     * De celle qui n'est plus là à celle qui revient. À un autre rythme, la plus récente n'a rien
     * repris de l'ancienne en naissant : seules passent les fois sautées depuis, dans l'ordre où
     * leurs identifiants sont nés (UUID v7).
     *
     * @param ?\DateTimeImmutable $left la fin qu'avait celle qui part, ou null si elle n'en avait pas
     */
    private function carry(Recurrence $older, Recurrence $newer, ?\DateTimeImmutable $left, \DateTimeImmutable $date): void
    {
        [$from, $to] = $newer->isWithdrawn() ? [$newer, $older] : [$older, $newer];
        $after = max($date, $newer->withdrawnUntil());
        $since = static fn (RecurrenceSkip $skip): bool => $skip->id->compare($newer->id) > 0;
        $sameRhythm = $newer->rhythm()->equals($older->rhythm());
        $leaving = self::byDay($this->recurrences->skipsAfter($from, $after));
        $own = self::byDay($this->recurrences->skipsAfter($to, $after));

        foreach (array_filter(array_diff_key($own, $leaving), $since) as $skip) {
            // Rendue pendant que l'autre était là : elle y tombait, et ne la saute plus.
            if ((null === $left || $skip->date <= $left) && $from->rhythm()->fallsOn($skip->date, $from->firstDay)) {
                $this->recurrences->unskip($to, $skip->date);
            }
        }
        foreach ($sameRhythm ? $leaving : array_filter($leaving, $since) as $day => $skip) {
            if (!$skip->held) {
                $this->recurrences->detachAgain($to, $skip->date);
            } elseif (isset($own[$day]) && $since($own[$day])) {
                $this->recurrences->holdReturned($to, $skip->date);
            } else {
                // Effacée avant la coupe, elle le reste.
                $this->recurrences->hold($to, $skip->date);
            }
        }
    }

    /**
     * @param list<RecurrenceSkip> $skips
     *
     * @return array<string, RecurrenceSkip>
     */
    private static function byDay(array $skips): array
    {
        return array_combine(array_map(static fn (RecurrenceSkip $skip): string => $skip->date->format('Y-m-d'), $skips), $skips);
    }
}
