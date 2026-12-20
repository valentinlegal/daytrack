<?php

namespace App\Mcp;

use App\Day\Block;
use App\Day\DayView;
use App\Day\Grid;
use App\Day\Quarter;
use App\Day\SpelledDay;
use App\Entity\Recurrence;
use App\Sending\SendState;
use App\Sending\TicketFate;

/**
 * Une journée telle que le client MCP la lit : ce que l'écran en montre, sans ce qui ne sert
 * qu'à dessiner la page — les récurrences en cours, les jours déjà envoyés à venir.
 *
 * @phpstan-type Rule array{id: string, kind: string, weekdays: list<int>, everyWeeks: int, monthWeek: ?int, monthDay: ?int, until: ?string}
 * @phpstan-type Blocks list<array{start: string, end: string, kind: string, ticket: ?string, title: ?string, comment: ?string, recurrence: ?Rule}>
 */
final class DayReport
{
    /**
     * @param \DateTimeImmutable $today d'une autre année, le jour se nomme avec la sienne
     *
     * @return array{
     *     date: string,
     *     day: string,
     *     version: int,
     *     working: bool,
     *     declaredOff: bool,
     *     objective: int,
     *     blocks: Blocks,
     *     gaps: list<array{start: string, end: string}>,
     *     figures: array{worked: int, remaining: int, balance: int, projectedEnd: ?string},
     *     send: array{
     *         state: string,
     *         sentAt: ?array{date: string, time: string},
     *         attemptedAt: ?array{date: string, time: string},
     *         failure: ?string,
     *         note: ?string,
     *         tickets: list<array{ticket: string, title: ?string, minutes: int, removed: bool, fate: ?string, reason: ?string, inJira: ?int}>,
     *     },
     * }
     */
    public static function of(DayView $view, \DateTimeImmutable $today): array
    {
        $send = $view->send->toArray();

        return [
            'date' => $view->date->format('Y-m-d'),
            'day' => SpelledDay::of($view->date, $today),
            'version' => $view->version,
            'working' => $view->working,
            'declaredOff' => $view->declaredOff,
            'objective' => $view->objective,
            'blocks' => self::blocks($view->grid, $view),
            'gaps' => array_map(static fn (array $gap): array => ['start' => Quarter::format($gap[0]), 'end' => Quarter::format($gap[1])], $view->grid->gaps()),
            'figures' => $view->figures->toArray(),
            'send' => [
                'state' => $send['state'],
                'sentAt' => $send['sentAt'],
                'attemptedAt' => $send['attemptedAt'],
                'failure' => $send['failure'],
                'note' => self::note($view, $today),
                'tickets' => self::sentTickets($view),
            ],
        ];
    }

    /**
     * Les blocs d'une grille de cette journée, avec le titre que Jira donne de leur ticket, et
     * la règle de la récurrence qui les pose.
     *
     * @return Blocks
     */
    public static function blocks(Grid $grid, DayView $view): array
    {
        return array_map(static function (Block $block) use ($view): array {
            $recurrence = null === $block->recurrence ? null : ($view->recurrences[$block->recurrence] ?? null);

            return [
                'start' => Quarter::format($block->start),
                'end' => Quarter::format($block->end),
                'kind' => $block->content->kind->value,
                'ticket' => $block->content->ticket,
                'title' => null === $block->content->ticket ? null : ($view->tickets[$block->content->ticket]['title'] ?? null),
                'comment' => $block->content->comment,
                'recurrence' => null === $recurrence ? null : self::rule($recurrence),
            ];
        }, $grid->blocks());
    }

    /**
     * La règle d'une récurrence, comme la fenêtre d'un bloc la règle : de quoi la dire, et la
     * changer (set_recurrence).
     *
     * @return Rule
     */
    public static function rule(Recurrence $recurrence): array
    {
        $rhythm = $recurrence->rhythm();

        return [
            'id' => $recurrence->id->toRfc4122(),
            'kind' => $rhythm->kind->value,
            'weekdays' => $rhythm->weekdays,
            'everyWeeks' => $rhythm->everyWeeks,
            'monthWeek' => $rhythm->monthWeek,
            'monthDay' => $rhythm->monthDay,
            'until' => $recurrence->until?->format('Y-m-d'),
        ];
    }

    /**
     * Ce qu'un envoi qui a échoué ne change pas, comme la fenêtre du résultat le dit : sans quoi
     * « absent » se lirait comme si Jira n'avait plus rien de ce jour.
     */
    private static function note(DayView $view, \DateTimeImmutable $today): ?string
    {
        $sentAt = $view->send->sentAt;

        return SendState::Failed === $view->send->state && null !== $sentAt && $view->figures->worked > 0
            ? \sprintf('Jira garde les heures de l\'envoi du %s à %s.', SpelledDay::of($sentAt, $today), $sentAt->format('H:i'))
            : null;
    }

    /**
     * Ce que les fenêtres de l'envoi disent de chaque ticket : ceux de la journée, et ce qui en
     * est arrivé, quand le dernier essai a envoyé la journée telle qu'elle est ; puis ceux
     * retirés depuis un envoi, dont le renvoi retire les heures de Jira.
     *
     * @return list<array{ticket: string, title: ?string, minutes: int, removed: bool, fate: ?string, reason: ?string, inJira: ?int}>
     */
    private static function sentTickets(DayView $view): array
    {
        $send = $view->send;
        $told = \in_array($send->state, [SendState::Sent, SendState::Partial, SendState::Unverified, SendState::Failed], true);
        $minutes = [];
        foreach ($told ? $view->grid->blocks() : [] as $block) {
            $ticket = $block->content->ticket;
            if (null !== $ticket) {
                $minutes[$ticket] = ($minutes[$ticket] ?? 0) + $block->minutes();
            }
        }

        $inJira = $send->minutesInJira();
        $tickets = [];
        foreach ([...array_keys($minutes), ...$send->removed] as $ticket) {
            $failure = $send->outcomes[$ticket] ?? null;
            $vanished = \in_array($ticket, $send->vanished, true);
            $removed = !isset($minutes[$ticket]);
            $fate = match (true) {
                $vanished, SendState::Sent === $send->state, \array_key_exists($ticket, $send->outcomes) => TicketFate::of($failure, $inJira[$ticket] ?? null, $vanished),
                // L'essai n'en dit rien : rien n'a pu partir.
                $told => TicketFate::Absent,
                default => null,
            };
            $tickets[] = [
                'ticket' => $ticket,
                'title' => $view->tickets[$ticket]['title'] ?? null,
                'minutes' => $minutes[$ticket] ?? 0,
                'removed' => $removed,
                // Retiré de la journée, il dit ce que Jira en garde, comme à l'écran.
                'fate' => match (true) {
                    $removed && TicketFate::Sent === $fate => 'withdrawn',
                    $removed && (TicketFate::Absent === $fate || TicketFate::Partial === $fate) => 'kept',
                    default => $fate?->value,
                },
                'reason' => $failure?->value,
                'inJira' => $inJira[$ticket] ?? null,
            ];
        }

        return $tickets;
    }
}
