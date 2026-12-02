<?php

namespace App\Api\Input;

use App\Day\SlotContent;
use Symfony\Component\Validator\Constraints as Assert;
use Symfony\Component\Validator\Context\ExecutionContextInterface;

/**
 * Ce qu'un geste sur la grille et la fenêtre d'un bloc vérifient et lisent de la même façon
 * dans leurs créneaux ($changes) : aucun quart d'heure deux fois, les tickets qu'ils nomment,
 * ce que devient chaque quart d'heure.
 */
trait ChangesSlots
{
    #[Assert\Callback]
    public function validateOverlap(ExecutionContextInterface $context): void
    {
        $seen = [];
        foreach ($this->changes as $index => $change) {
            foreach ($change->quarters() as $start) {
                if (isset($seen[$start])) {
                    $context->buildViolation('Deux créneaux du geste couvrent le même quart d\'heure.')
                        ->atPath(\sprintf('changes[%d]', $index))
                        ->addViolation();

                    break;
                }
                $seen[$start] = true;
            }
        }
    }

    public function namedTickets(): array
    {
        $tickets = [];
        foreach ($this->changes as $index => $change) {
            if (SlotChangeInput::WORK === $change->kind && null !== $change->ticket) {
                $tickets[\sprintf('changes[%d].ticket', $index)] = $change->ticket;
            }
        }

        return $tickets;
    }

    /**
     * Chaque quart d'heure que le geste nomme, par son début, et ce qu'il devient.
     *
     * @return array<int, ?SlotContent>
     */
    public function quarters(): array
    {
        $quarters = [];
        foreach ($this->changes as $change) {
            $content = $change->content();
            foreach ($change->quarters() as $start) {
                $quarters[$start] = $content;
            }
        }

        return $quarters;
    }
}
