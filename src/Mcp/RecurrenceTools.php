<?php

namespace App\Mcp;

use App\Api\Input\RecurrenceInput;
use App\Api\Input\RecurrenceRuleInput;
use App\Api\Input\ReplacedRecurrenceInput;
use App\Api\Input\SlotChangeInput;
use App\Api\Refusal;
use App\Day\Block;
use App\Day\DayReader;
use App\Day\DayView;
use App\Day\DayWriter;
use App\Day\Quarter;
use App\Day\UserCalendar;
use App\Entity\Recurrence;
use App\Jira\TicketBook;
use App\Recurrence\RecurrenceSpec;
use App\Recurrence\RhythmKind;
use App\Recurrence\SeenRecurrence;
use App\Repository\RecurrenceRepository;
use Mcp\Capability\Attribute\McpTool;
use Mcp\Capability\Attribute\Schema;
use Mcp\Schema\ToolAnnotations;
use Symfony\Component\Uid\Uuid;
use Symfony\Component\Validator\Validator\ValidatorInterface;

/**
 * La case « Récurrence » de la fenêtre d'un bloc, pour le client MCP : elle crée la récurrence
 * d'un bloc posé, ou change la règle de celle qui le pose, par RecurrenceInput et DayWriter,
 * comme la page. Seule la règle change, le bloc reste tel qu'il est : l'écran n'y demande rien,
 * sauf quand le bloc en allonge un qui revient. Poser un bloc, ou changer ce qu'il porte, passe
 * par change_blocks et ses questions.
 */
final readonly class RecurrenceTools
{
    /** Les prochains jours que la réponse annonce, au plus. */
    private const int NEXT_MAX = 5;

    /** La règle, telle que la fenêtre la règle et que read_days la rend, sous les noms de RecurrenceInput. */
    private const array RULE = [
        'kind' => ['type' => 'string', 'enum' => [RhythmKind::Weekly->value, RhythmKind::MonthlyWeekday->value, RhythmKind::MonthlyDate->value]],
        'weekdays' => ['type' => 'array', 'items' => ['type' => 'integer']],
        'everyWeeks' => ['type' => 'integer'],
        'monthWeek' => ['type' => ['integer', 'null']],
        'monthDay' => ['type' => ['integer', 'null']],
        'until' => ['type' => ['string', 'null']],
    ];

    public function __construct(
        private DayReader $reader,
        private DayWriter $writer,
        private UserCalendar $calendar,
        private ValidatorInterface $validator,
        private JiraPace $pace,
        private DayAnswers $answers,
        private TicketBook $tickets,
        private RecurrenceRepository $recurrences,
    ) {
    }

    /**
     * @param array{kind?: string, weekdays?: list<int|float>, everyWeeks?: int|float, monthWeek?: int|float|null, monthDay?: int|float|null, until?: ?string}            $recurrence
     * @param ?array{id: string, kind?: string, weekdays: list<int|float>, everyWeeks?: int|float, monthWeek?: int|float|null, monthDay?: int|float|null, until: ?string} $replaces
     *
     * @return array<string, mixed>
     */
    #[McpTool(
        name: 'set_recurrence',
        description: 'Makes a block already on a day come back by a rule, as the "Recurrence" box of its window on screen: from this day on, or from tomorrow for a past day; earlier days never change. A block that does not recur gets one; for a block that does, pass in "replaces" its "recurrence" as read_days gave it, and its rule changes. To create a recurring block, put it first with change_blocks on the first day it comes back, then call this tool with the version it answered. The block keeps its ticket, comment and hours: change them with change_blocks. "recurrence": "weekly" on its "weekdays", 1 for Monday to 7 for Sunday, working days only, every "everyWeeks" weeks, 1 to 4; "monthly_weekday", the "monthWeek"th of its one weekday in the month, 1 to 4, or -1 for the last; "monthly_date" on "monthDay", 1 to 31; a monthly rule falls on the block\'s day. "until": its last day, or null. Each day it falls on, if worked, it places its block on the quarter hours left free, never over an entry. Two recurrences never want the same slot: that is refused, so tell the user and offer another rule, hours or end. "question" "extend": nothing written, the block lengthens the recurring one listed, of the same ticket, comment and rule, as on screen; an answer to change_blocks is none to it. Ask the user, then call again with "extend": true to lengthen the recurrence from this day on, or false to merge both on this day only, out of the recurrence, with no "recurrence" in the answer. "done": nothing else changed; "recurrence", its rule as it is now; "next", the next days it places its block on, up to the end of next month; and the day. "refused": nothing written, and why; a block put just before stays, which the user may want removed. Tell the user what it will place, in words: "chaque lundi de 10:00 à 10:30, à partir du lundi 21 décembre".',
        annotations: new ToolAnnotations(destructiveHint: true, idempotentHint: true, openWorldHint: true),
    )]
    #[Schema(additionalProperties: false)]
    public function setRecurrence(
        #[Schema(definition: DayAnswers::DATE)]
        string $date,
        #[Schema(definition: DayAnswers::VERSION)]
        int|float $version,
        #[Schema(definition: ['type' => 'string', 'description' => 'The block\'s "start", "HH:MM", as read_days gave it.'])]
        string $start,
        #[Schema(definition: ['type' => 'object', 'additionalProperties' => false, 'properties' => self::RULE, 'description' => 'The rule it comes back by.'])]
        array $recurrence,
        #[Schema(definition: ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'weekdays', 'until'], 'properties' => ['id' => ['type' => 'string']] + self::RULE, 'description' => 'For a block that already recurs: its "recurrence", as read_days gave it.'])]
        ?array $replaces = null,
        #[Schema(definition: ['type' => 'boolean', 'description' => 'The user\'s answer to "extend".'])]
        ?bool $extend = null,
    ): array {
        $view = $this->answers->seen($date, $version);
        if (!$view instanceof DayView) {
            return $view;
        }
        $block = self::blockAt($view, $start);
        if (null === $block) {
            return $this->answers->refused($view, [['field' => 'start', 'message' => \sprintf('Aucun bloc ne commence à %s ce jour-là.', $start)]]);
        }
        $linked = null === $block->recurrence ? null : ($view->recurrences[$block->recurrence] ?? null);
        // Ce que le client a lu du bloc : la récurrence qu'il change, ou aucune.
        if ($linked?->id->toRfc4122() !== ($replaces['id'] ?? null)) {
            return $this->answers->refused($view, [['field' => 'replaces', 'message' => null === $linked
                ? 'Ce bloc ne revient pas : relisez la journée.'
                : 'Ce bloc revient déjà : donnez sa récurrence, telle que read_days l\'a rendue.']]);
        }

        $content = $block->content;
        $rule = new RecurrenceRuleInput(
            self::integers($recurrence['weekdays'] ?? []),
            $recurrence['until'] ?? null,
            $recurrence['kind'] ?? RhythmKind::Weekly->value,
            self::integer($recurrence['everyWeeks'] ?? 1),
            null === ($recurrence['monthWeek'] ?? null) ? null : self::integer($recurrence['monthWeek']),
            null === ($recurrence['monthDay'] ?? null) ? null : self::integer($recurrence['monthDay']),
        );
        $input = new RecurrenceInput(
            $view->version,
            [new SlotChangeInput(Quarter::format($block->start), Quarter::format($block->end), $content->isWork() ? SlotChangeInput::WORK : SlotChangeInput::PAUSE, $content->ticket, $content->comment)],
            $rule,
            null === $linked || null === $replaces ? null : new ReplacedRecurrenceInput($linked->id->toRfc4122(), self::integers($replaces['weekdays']), $replaces['until']),
        );
        $paced = $this->pace->refusal(\count($this->tickets->unknown(array_values($input->namedTickets()))));
        $refused = null === $paced ? DayAnswers::violations($this->validator->validate($input)) : [['field' => null, 'message' => $paced]];
        if ([] !== $refused) {
            return $this->answers->refused($view, $refused);
        }

        $spec = $rule->spec();
        // La même règle : rien ne part, comme la fenêtre qu'on ferme sans rien changer.
        if (null !== $linked && self::sameRule($spec, $linked)) {
            return $this->answers->of($view, 'done', ['recurrence' => DayReport::rule($linked), 'next' => $this->next($linked, $view->date)]);
        }
        $extended = null === $linked ? $this->extended($view, $block, $spec) : null;
        if (null !== $extended && null === $extend) {
            return $this->answers->of($view, 'question', ['questions' => [['question' => 'extend', 'blocks' => array_values(array_filter(
                DayReport::blocks($view->grid, $view),
                static fn (array $shown): bool => ($shown['recurrence']['id'] ?? null) === $extended[0]->id->toRfc4122(),
            ))]]]);
        }

        try {
            if (null !== $extended && false === $extend) {
                // Les deux en un seul bloc, ce jour-là seulement : la fois quitte sa récurrence.
                $written = $this->writer->changeSlots($view->date, $view->version, array_fill_keys([...$extended[1], ...array_keys($input->quarters())], $block->content));

                return $this->answers->of(null === $written ? $this->reader->view($view->date) : $this->reader->viewOf($written), 'done');
            }
            $replaced = null === $extended ? $input->replaced() : new SeenRecurrence($extended[0]->id, $extended[0]->rhythm()->weekdays, $extended[0]->until);
            $saved = $this->writer->saveRecurrence($view->date, $view->version, $input->quarters(), $spec, $replaced);
        } catch (Refusal $refusal) {
            return $this->answers->refusal($view->date, $refusal);
        }

        // La dernière fin changée est celle de la récurrence qui pose désormais le bloc.
        $changed = array_last($saved->untils);
        $result = null === $changed ? null : $this->recurrences->byId(Uuid::fromString($changed->recurrence));
        if (null === $result) {
            throw new \LogicException('Une récurrence enregistrée ne se relit pas.');
        }

        return $this->answers->of(null === $saved->day ? $this->reader->view($view->date) : $this->reader->viewOf($saved->day), 'done', [
            'recurrence' => DayReport::rule($result),
            'next' => $this->next($result, $view->date),
        ]);
    }

    /**
     * Les prochains jours où elle pose son bloc, tels que read_days les montre : après ce jour et
     * après aujourd'hui, jusqu'au dernier que le calendrier ouvre.
     *
     * @return list<string>
     */
    private function next(Recurrence $recurrence, \DateTimeImmutable $date): array
    {
        $next = [];
        $id = $recurrence->id->toRfc4122();
        $day = max($date, $this->calendar->today());
        while (\count($next) < self::NEXT_MAX && null !== ($day = $this->calendar->open($day->modify('+1 day')->format('Y-m-d')))) {
            if ($recurrence->fallsOn($day) && \in_array($id, $this->reader->view($day)->grid->recurrences(), true)) {
                $next[] = $day->format('Y-m-d');
            }
        }

        return $next;
    }

    /**
     * La récurrence que le bloc allonge, comme la fenêtre la trouve (assets/day/recurrenceDraft.ts,
     * extension) — d'aujourd'hui ou d'un jour à venir, posée en entier ce jour-là, du même contenu,
     * collée au bloc —, si la règle choisie est la sienne ; avec sa fois. Aucune si deux s'y prêtent.
     *
     * @return ?array{Recurrence, list<int>}
     */
    private function extended(DayView $view, Block $block, RecurrenceSpec $spec): ?array
    {
        if ($view->date->format('Y-m-d') < $this->calendar->today()->format('Y-m-d')) {
            return null;
        }
        $found = [];
        foreach ($view->recurrences as $id => $recurrence) {
            $occurrence = array_values(array_filter(Quarter::between(Quarter::FIRST, Quarter::DAY_END), static fn (int $start): bool => $id === $view->grid->linkAt($start)));
            if ($occurrence === $recurrence->quarters() && $recurrence->content()->equals($block->content) && ($recurrence->end === $block->start || $block->end === $recurrence->start)) {
                $found[] = [$recurrence, $occurrence];
            }
        }

        return 1 === \count($found) && self::sameRule($spec, $found[0][0]) ? $found[0] : null;
    }

    private static function sameRule(RecurrenceSpec $spec, Recurrence $recurrence): bool
    {
        return $spec->rhythm->equals($recurrence->rhythm()) && $spec->until?->format('Y-m-d') === $recurrence->until?->format('Y-m-d');
    }

    private static function blockAt(DayView $view, string $start): ?Block
    {
        $minute = Quarter::parse($start);
        foreach ($view->grid->blocks() as $block) {
            if ($block->start === $minute) {
                return $block;
            }
        }

        return null;
    }

    /** Un entier qui ne tient pas devient 0, que le validateur refuse hors de ses bornes. */
    private static function integer(int|float $value): int
    {
        return DayAnswers::integer($value) ?? 0;
    }

    /**
     * @param list<int|float> $values
     *
     * @return list<int>
     */
    private static function integers(array $values): array
    {
        return array_map(self::integer(...), $values);
    }
}
