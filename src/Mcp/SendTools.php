<?php

namespace App\Mcp;

use App\Api\Refusal;
use App\Day\DayReader;
use App\Day\DayView;
use App\Jira\JiraLink;
use App\Sending\AlreadySending;
use App\Sending\DaySender;
use App\Sending\NothingToSend;
use App\Sending\NotLinked;
use App\Sending\SendState;
use Mcp\Capability\Attribute\McpTool;
use Mcp\Capability\Attribute\Schema;
use Mcp\Schema\ToolAnnotations;

/**
 * L'envoi sur Jira par le client MCP, par le chemin de la page (DaySender) : Jira est relu, et
 * chaque ticket dit ce qui en est arrivé. La demande de l'utilisateur y tient lieu de la
 * confirmation de l'écran ; sous l'objectif, l'outil la lui redemande.
 */
final readonly class SendTools
{
    /**
     * Les jours d'un appel : parti, il ne s'arrête plus, même si l'utilisateur l'annule chez son
     * client. Au-delà d'une semaine, il en faut un autre.
     */
    private const int DAYS_MAX = 7;

    public function __construct(
        private DayReader $reader,
        private DaySender $sender,
        private JiraLink $link,
        private JiraPace $pace,
        private DayAnswers $answers,
    ) {
    }

    /**
     * @param list<array{date: string, version: int|float, anyway?: bool}> $days
     *
     * @return array{days: list<array<string, mixed>>}
     */
    #[McpTool(
        name: 'send_days',
        description: 'Sends the user\'s days to Jira, only when they ask for it, then reads Jira again to check. The hours the user already declared in Jira that day, on the day\'s tickets and on those DayTrack sent before, are replaced by the day\'s; pauses are not sent. Each day answers for itself, with the day as it is now. "sent": Jira holds the very hours of the day; still tell the user of any "vanished" ticket. "incomplete": it does not, or DayTrack could not check: tell the user what "send" says, ticket by ticket. "refused": nothing sent, and why. "question" "objective": nothing sent, the day is under its objective by "remaining" minutes. Unless they already answered in the conversation, offer the user to fill the day, to lower its objective with set_objectives, or to send it anyway; then call again, with "anyway": true to send it as it is. In "send", "state" is "nothing" (no ticket to send), "unsent", "sending" (still going: read the day again later), "sent", "modified" (sent at "sentAt", then changed), "partial", "unverified" or "failed" (nothing got there this time; "note" says what Jira still holds from an earlier sending). "fate" is what became of a ticket: "sent"; "partial", Jira holds "inJira" minutes, not the day\'s; "absent", this sending left nothing there; "unverified", its hours may be there, DayTrack could not read them back; for a "removed" ticket, which left the day, "withdrawn", "kept" when Jira may still have its hours, or "vanished" when Jira no longer finds it, which the user must check in Jira; null before a sending. "reason" says why: "closed", "rejected" or "not_found" is Jira\'s refusal, which sending again does not lift; "token_refused" waits for a new token; after any other, sending again later completes the day, and never writes an hour twice. "failure" "refused" or "missing_scope": Jira refuses the token, which the user renews in DayTrack\'s settings. A sending cannot be stopped, and can take a minute or two a day: send few days at a time. If the call fails or times out, read the days again first.',
        annotations: new ToolAnnotations(destructiveHint: true, idempotentHint: true, openWorldHint: true),
    )]
    #[Schema(additionalProperties: false)]
    public function sendDays(
        #[Schema(definition: [
            'type' => 'array',
            'minItems' => 1,
            'maxItems' => self::DAYS_MAX,
            'description' => 'The days to send: those the conversation is about, never today by default.',
            'items' => [
                'type' => 'object',
                'additionalProperties' => false,
                'required' => ['date', 'version'],
                'properties' => [
                    'date' => DayAnswers::DATE,
                    'version' => DayAnswers::VERSION,
                    'anyway' => ['type' => 'boolean', 'description' => 'The user\'s answer to "objective": true to send the day under its objective.'],
                ],
            ],
        ])]
        array $days,
    ): array {
        return ['days' => array_map($this->sendDay(...), $days)];
    }

    /**
     * @param array{date: string, version: int|float, anyway?: bool} $entry
     *
     * @return array<string, mixed>
     */
    private function sendDay(array $entry): array
    {
        $view = $this->answers->seen($entry['date'], $entry['version']);
        if (!$view instanceof DayView) {
            return $view;
        }
        // Ce que le bouton de l'écran n'envoie pas non plus se dit avant toute question.
        $idle = match (true) {
            SendState::Nothing === $view->send->state => new NothingToSend(),
            SendState::Sending === $view->send->state => new AlreadySending(),
            null === $this->link->current() => new NotLinked(),
            default => null,
        };
        if (null !== $idle) {
            return $this->answers->refusal($view->date, $idle);
        }
        if (SendState::Sent === $view->send->state) {
            return $this->answers->refused($view, [['field' => null, 'message' => 'Cette journée est déjà envoyée, et n\'a pas changé depuis.']]);
        }
        if ($view->figures->remaining > 0 && true !== ($entry['anyway'] ?? false)) {
            return $this->answers->of($view, 'question', ['questions' => [['question' => 'objective', 'remaining' => $view->figures->remaining]]]);
        }
        $paced = $this->pace->refusal();
        if (null !== $paced) {
            return $this->answers->refused($view, [['field' => null, 'message' => $paced]]);
        }

        try {
            $this->sender->send($view->date, $view->version);
        } catch (Refusal $refusal) {
            return $this->answers->refusal($view->date, $refusal);
        }

        $sent = $this->reader->view($view->date);

        // Une journée vidée n'a plus rien à envoyer une fois ses heures retirées de Jira.
        return $this->answers->of($sent, \in_array($sent->send->state, [SendState::Sent, SendState::Nothing], true) ? 'sent' : 'incomplete');
    }
}
