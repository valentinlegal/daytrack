<?php

namespace App\Recurrence;

/** Ce que la fenêtre d'un ticket règle d'une récurrence : son rythme et sa fin. */
final readonly class RecurrenceSpec
{
    public function __construct(
        public Rhythm $rhythm,
        public ?\DateTimeImmutable $until,
    ) {
    }

    /**
     * Pourquoi elle se refuse sur un bloc de ce jour-là, ou null. Ses jours se choisissent parmi
     * les jours travaillés : un jour décoché depuis reste à la récurrence remplacée qui l'avait
     * déjà ($kept), un jour non travaillé nouveau se refuse. Un rythme mensuel est un de ceux que
     * le jour du bloc permet, et sa fin ne vient pas avant lui. La fenêtre en propose autant, sur
     * les cas de tests/cases/recurrence-rules.json.
     *
     * @param list<int> $workingDays
     * @param list<int> $kept        les jours de la récurrence remplacée
     */
    public function refusalOn(\DateTimeImmutable $date, array $workingDays, array $kept, \DateTimeImmutable $today): ?RecurrenceRefused
    {
        foreach ($this->rhythm->weekdays as $weekday) {
            if (!\in_array($weekday, $workingDays, true) && !\in_array($weekday, $kept, true)) {
                return RecurrenceRefused::notWorking($weekday);
            }
        }
        if (!$this->rhythm->permittedBy($date)) {
            return RecurrenceRefused::notPermitted();
        }

        return null !== $this->until && $this->until < $date ? RecurrenceRefused::endsBefore($date, $today) : null;
    }
}
