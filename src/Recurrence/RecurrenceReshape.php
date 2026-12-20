<?php

namespace App\Recurrence;

use App\Day\Quarter;
use App\Day\SlotContent;
use App\Entity\Recurrence;

/**
 * Ce qu'un geste fait d'une récurrence changée à partir de cette fois : ses heures, son
 * contenu. DayWriter l'écrit ; le client MCP ne demande « cette fois ou les suivantes » que
 * lorsque les suivantes s'y prêtent.
 */
final class RecurrenceReshape
{
    /**
     * Les heures d'une récurrence changée à partir de cette fois, [début, fin], ou null si le
     * geste ne s'y prête pas. La fenêtre écrit dans sa plage — un autre ticket ou commentaire,
     * un autre rythme —, et ses heures ne changent pas. La grille l'allonge, d'un contenu
     * identique au sien qui prolonge sa plage, ou la raccourcit, en effaçant son haut ou son
     * bas : ses heures deviennent sa plage d'avant, plus ce qui la prolonge, ou moins ce qui
     * s'en efface, d'un seul tenant et jamais vide. Rien d'autre : ni un autre contenu hors de sa
     * plage, ni un effacement qui la couperait en deux, ni les deux à la fois, qui la déplacerait.
     *
     * @param array<int, ?SlotContent> $changes
     *
     * @return ?array{int, int}
     */
    public static function hoursAfter(Recurrence $old, array $changes): ?array
    {
        $own = $old->quarters();
        $content = self::oneContent($changes);
        if (null !== $content && [] === array_diff(array_keys($changes), $own)) {
            return [$old->start, $old->end];
        }
        $quarters = array_fill_keys($own, true);
        $erased = false;
        $added = false;
        foreach ($changes as $start => $cell) {
            if (null === $cell) {
                if (!isset($quarters[$start])) {
                    return null;
                }
                unset($quarters[$start]);
                $erased = true;
            } elseif ($cell->equals($old->content())) {
                $added = $added || !\in_array($start, $own, true);
                $quarters[$start] = true;
            } else {
                return null;
            }
        }
        // L'un ou l'autre : allonger et raccourcir d'un même geste la déplacerait.
        if ($erased && $added) {
            return null;
        }
        $starts = array_keys($quarters);
        if ([] === $starts || !self::oneRange($starts)) {
            return null;
        }

        return [min($starts), max($starts) + Quarter::MINUTES];
    }

    /**
     * Le seul contenu que la fenêtre écrit, ou null si elle en écrit plusieurs, ou efface.
     *
     * @param array<int, ?SlotContent> $changes
     */
    public static function oneContent(array $changes): ?SlotContent
    {
        $first = reset($changes);
        if (null === $first || false === $first) {
            return null;
        }
        foreach ($changes as $content) {
            if (null === $content || !$content->equals($first)) {
                return null;
            }
        }

        return $first;
    }

    /**
     * Des quarts d'heure qui se suivent, sans trou.
     *
     * @param list<int> $starts
     */
    public static function oneRange(array $starts): bool
    {
        sort($starts);

        return [] !== $starts && end($starts) - $starts[0] === (\count($starts) - 1) * Quarter::MINUTES;
    }
}
