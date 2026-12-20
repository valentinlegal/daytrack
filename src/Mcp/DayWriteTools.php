<?php

namespace App\Mcp;

use App\Api\ApiError;
use App\Api\Input\ObjectiveInput;
use App\Api\Input\SlotChangeInput;
use App\Api\Input\SlotsInput;
use App\Api\Refusal;
use App\Day\DayReader;
use App\Day\DayView;
use App\Day\DayWriter;
use App\Day\Grid;
use App\Day\Quarter;
use App\Day\SlotContent;
use App\Day\SpelledDay;
use App\Day\UserCalendar;
use App\Entity\Day;
use App\Jira\TicketBook;
use App\Recurrence\RecurrenceReshape;
use App\Recurrence\RecurrenceSpec;
use App\Recurrence\SeenRecurrence;
use Mcp\Capability\Attribute\McpTool;
use Mcp\Capability\Attribute\Schema;
use Mcp\Schema\ToolAnnotations;
use Symfony\Component\Validator\Validator\ValidatorInterface;

/**
 * Les gestes du client MCP sur les journées, par le chemin de la page : les mêmes objets
 * d'entrée, le même validateur, puis DayWriter. Ce que l'écran demande avant un geste,
 * l'outil le refuse sans réponse, et rend la question.
 *
 * Chaque jour répond pour lui — fait, refusé, ou question —, sans transaction entre les
 * jours. Un geste porte la version du jour que read_days a rendue : changé depuis, il se
 * refuse, comme celui d'un onglet en retard, et ses questions valent pour ce que le client a lu.
 *
 * @phpstan-type Change array{start: string, end: string, kind: string, ticket?: ?string, comment?: ?string}
 */
final readonly class DayWriteTools
{
    public function __construct(
        private DayReader $reader,
        private DayWriter $writer,
        private UserCalendar $calendar,
        private ValidatorInterface $validator,
        private JiraPace $pace,
        private DayAnswers $answers,
        private TicketBook $tickets,
    ) {
    }

    /**
     * @param list<array{date: string, version: int|float, changes: list<Change>, replace?: bool, scope?: string, open?: bool}> $days
     *
     * @return array{days: list<array<string, mixed>>}
     */
    #[McpTool(
        name: 'change_blocks',
        description: 'Changes quarter hours of the user\'s days, as a gesture on DayTrack\'s grid: puts a ticket or a pause on them, or empties them, by the rules of the screen. Each day carries the "version" read_days gave: changed since, it is refused, read it again. Each day answers for itself. "done": the day as it is now, and "before", the blocks its changed quarter hours held before your gesture: what you replaced, and what to write back to undo it. "refused": nothing written, and why. "question": nothing written, the user must answer first, as on screen. "replace" lists the tickets your gesture would cover with another ticket or a pause; a pause is overwritten without asking. "scope" lists the blocks placed by a recurrence, today or later, that your gesture changes, erases, lengthens or shortens: "once" changes this day only, the block leaving its recurrence; "following" changes the recurrence from this day on, its ticket, comment or hours, and erased whole, it stops; earlier days never change; "following" takes a gesture of its own, changing nothing else that day. Another entry may split such a block into pieces: erasing one whole piece and nothing else, or rewriting it with its own ticket, changes them all, whatever the answer; to change that piece alone, name the others too, as they are. "closed": the day is not worked, by the settings or with a 0 objective, and empty, so the screen opens it only on request: "open": true writes in it anyway. Ask the user, with your recommendation, unless they already answered in the conversation, then call again with their answers. Rewriting a quarter hour with what it holds changes nothing: to lengthen a recurring block, write its new quarter hours with its very ticket and comment. To bring a stopped recurrence back, put its block again, then use set_recurrence.',
        annotations: new ToolAnnotations(destructiveHint: true, idempotentHint: false, openWorldHint: true),
    )]
    #[Schema(additionalProperties: false)]
    public function changeBlocks(
        #[Schema(definition: [
            'type' => 'array',
            'minItems' => 1,
            'maxItems' => DayTools::DAYS_MAX,
            'description' => 'The days to change, each with its own changes.',
            'items' => [
                'type' => 'object',
                'additionalProperties' => false,
                'required' => ['date', 'version', 'changes'],
                'properties' => [
                    'date' => DayAnswers::DATE,
                    'version' => DayAnswers::VERSION,
                    'changes' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'description' => 'Quarter hours from "start" to "end", "HH:MM" on the 07:00-20:00 grid, and what they become.',
                        'items' => [
                            'type' => 'object',
                            'additionalProperties' => false,
                            'required' => ['start', 'end', 'kind'],
                            'properties' => [
                                'start' => ['type' => 'string'],
                                'end' => ['type' => 'string'],
                                'kind' => ['type' => 'string', 'enum' => [SlotChangeInput::WORK, SlotChangeInput::PAUSE, SlotChangeInput::EMPTY], 'description' => '"work" with a ticket, "pause", or "empty" to erase.'],
                                'ticket' => ['type' => ['string', 'null'], 'description' => 'For work: a Jira key, such as SHOP-482.'],
                                'comment' => ['type' => ['string', 'null'], 'description' => 'For work: one line, at most 500 characters.'],
                            ],
                        ],
                    ],
                    'replace' => ['type' => 'boolean', 'description' => 'The user\'s answer to "replace": true to cover their tickets.'],
                    'scope' => ['type' => 'string', 'enum' => ['once', 'following'], 'description' => 'The user\'s answer to "scope".'],
                    'open' => ['type' => 'boolean', 'description' => 'The user\'s answer to "closed": true to write in a day that is not worked.'],
                ],
            ],
        ])]
        array $days,
    ): array {
        return ['days' => array_map($this->changeDay(...), $days)];
    }

    /**
     * @param list<array{date: string, version: int|float, objective: int|float, withdraw?: bool}> $days
     *
     * @return array{days: list<array<string, mixed>>}
     */
    #[McpTool(
        name: 'set_objectives',
        description: 'Sets the objective of the user\'s days, in minutes, by quarter hours. 0 declares a day off, such as a holiday; the habitual objective of the settings is the default. A non-working day, by the settings, has none. Each day carries the "version" read_days gave. Each day answers for itself. "done": its previous objective, and the day as it is now. "refused": nothing written, and why. "question" "withdrawal": nothing written, 0 would withdraw these blocks placed by recurrences; tell the user before, unless they already answered in the conversation, then call again with "withdraw": true. Going back to an objective puts them back.',
        annotations: new ToolAnnotations(destructiveHint: true, idempotentHint: true, openWorldHint: false),
    )]
    #[Schema(additionalProperties: false)]
    public function setObjectives(
        #[Schema(definition: [
            'type' => 'array',
            'minItems' => 1,
            'maxItems' => DayTools::DAYS_MAX,
            'description' => 'The days to set, each with its objective.',
            'items' => [
                'type' => 'object',
                'additionalProperties' => false,
                'required' => ['date', 'version', 'objective'],
                'properties' => [
                    'date' => DayAnswers::DATE,
                    'version' => DayAnswers::VERSION,
                    'objective' => ['type' => 'integer', 'description' => 'In minutes, by quarter hours: 0 for a day off.'],
                    'withdraw' => ['type' => 'boolean', 'description' => 'The user\'s answer to "withdrawal": true to withdraw the recurring blocks.'],
                ],
            ],
        ])]
        array $days,
    ): array {
        return ['days' => array_map($this->objectiveDay(...), $days)];
    }

    /**
     * @param array{date: string, version: int|float, changes: list<Change>, replace?: bool, scope?: string, open?: bool} $entry
     *
     * @return array<string, mixed>
     */
    private function changeDay(array $entry): array
    {
        $view = $this->answers->seen($entry['date'], $entry['version']);
        if (!$view instanceof DayView) {
            return $view;
        }
        $input = new SlotsInput($view->version, array_map(
            static fn (array $change): SlotChangeInput => new SlotChangeInput($change['start'], $change['end'], $change['kind'], $change['ticket'] ?? null, $change['comment'] ?? null),
            $entry['changes'],
        ));
        // Chaque ticket que DayTrack ne connaît pas encore se demande à Jira : un client qui
        // boucle paie chaque demande, même celle d'un ticket introuvable, que rien ne garde.
        $paced = $this->pace->refusal(\count($this->tickets->unknown(array_values($input->namedTickets()))));
        $refused = null === $paced ? DayAnswers::violations($this->validator->validate($input)) : [['field' => null, 'message' => $paced]];
        if ([] !== $refused) {
            return $this->answers->refused($view, $refused);
        }

        // Un quart d'heure réécrit tel qu'il est ne change rien : il ne détache pas sa récurrence.
        $grid = $view->grid;
        $named = $input->quarters();
        $changes = array_filter($named, static fn (?SlotContent $content, int $start): bool => !self::same($grid->contentAt($start), $content), \ARRAY_FILTER_USE_BOTH);
        $following = $view->date < $this->calendar->today() ? [] : self::following($view, $changes, array_keys($named));
        // Les autres morceaux d'une fois changée par l'un d'eux, quelle que soit la réponse.
        foreach ($following as $own) {
            $changes += $own;
        }
        $questions = [];
        // Fermé à l'écran tant qu'il est vide, comme un samedi (assets/day/dayClosure.ts).
        if ((!$view->working || $view->declaredOff) && $grid->isEmpty() && [] !== $changes && true !== ($entry['open'] ?? false)) {
            $questions[] = ['question' => 'closed', 'reason' => $view->working
                ? 'Avec un objectif à 0h00, ce jour n\'est pas travaillé.'
                : \sprintf('%s n\'est pas un jour travaillé.', ucfirst(SpelledDay::weekday((int) $view->date->format('N'))))];
        }
        $replaced = self::replaced($grid, $changes);
        if ([] !== $replaced && true !== ($entry['replace'] ?? false)) {
            $questions[] = ['question' => 'replace', 'blocks' => DayReport::blocks(self::part($grid, $replaced), $view)];
        }
        if ([] !== $following && !isset($entry['scope'])) {
            $questions[] = ['question' => 'scope', 'blocks' => DayReport::blocks(self::part($grid, array_keys(array_intersect(self::links($grid), array_keys($following)))), $view)];
        }
        if ([] !== $questions) {
            return $this->answers->of($view, 'question', ['questions' => $questions]);
        }

        try {
            $written = match (true) {
                [] === $changes => null,
                'following' === ($entry['scope'] ?? null) && [] !== $following => $this->follow($view, $changes, $following),
                default => $this->writer->changeSlots($view->date, $view->version, $changes),
            };
        } catch (Refusal $refusal) {
            return $this->answers->refusal($view->date, $refusal);
        }

        return $this->answers->of(null === $written ? $this->reader->view($view->date) : $this->reader->viewOf($written), 'done', [
            'before' => DayReport::blocks(self::part($grid, array_keys($changes)), $view),
        ]);
    }

    /**
     * @param array{date: string, version: int|float, objective: int|float, withdraw?: bool} $entry
     *
     * @return array<string, mixed>
     */
    private function objectiveDay(array $entry): array
    {
        $view = $this->answers->seen($entry['date'], $entry['version']);
        if (!$view instanceof DayView) {
            return $view;
        }
        $objective = DayAnswers::integer($entry['objective']);
        $refused = null === $objective
            ? [['field' => 'objective', 'message' => 'Un objectif se compte en minutes entières.']]
            : DayAnswers::violations($this->validator->validate(new ObjectiveInput($view->version, $objective)));
        if (null === $objective || [] !== $refused) {
            return $this->answers->refused($view, $refused);
        }
        // Ce que le 0h00 retire : les blocs que ses récurrences y posent ou y prévoient
        // (Day::withdrawOccurrences) ; la vue n'en lie aucun à une récurrence finie avant ce jour.
        // 0 sur un jour dont c'est l'objectif habituel n'en fait pas un congé, et un jour non
        // travaillé se refuse sans question.
        $withdrawn = 0 === $objective && $objective !== $view->habitualObjective && $view->working && !$view->declaredOff ? array_keys(self::links($view->grid)) : [];
        if ([] !== $withdrawn && true !== ($entry['withdraw'] ?? false)) {
            return $this->answers->of($view, 'question', ['questions' => [['question' => 'withdrawal', 'blocks' => DayReport::blocks(self::part($view->grid, $withdrawn), $view)]]]);
        }

        try {
            $written = $this->writer->setObjective($view->date, $view->version, $objective);
        } catch (Refusal $refusal) {
            return $this->answers->refusal($view->date, $refusal);
        }

        return $this->answers->of($this->reader->viewOf($written), 'done', ['previousObjective' => $view->objective]);
    }

    /**
     * « Cette fois et les suivantes », d'un geste qui ne change qu'une récurrence ce jour-là :
     * arrêtée à partir de ce jour quand il efface toute sa fois, comme la corbeille de l'écran,
     * sinon changée — ticket, commentaire, heures —, son rythme et sa fin gardés.
     *
     * @param array<int, ?SlotContent>                $changes
     * @param array<string, array<int, ?SlotContent>> $following
     */
    private function follow(DayView $view, array $changes, array $following): ?Day
    {
        $id = array_key_first($following);
        if (null === $id || 1 !== \count($following) || \count($following[$id]) !== \count($changes)) {
            throw new Refusal(ApiError::Invalid, 'scope', 'Avec les suivantes, un geste ne change qu\'une récurrence, et rien d\'autre ce jour-là : faites le reste à part.');
        }
        $recurrence = $view->recurrences[$id];
        $stops = self::erases($changes) && [] === array_diff(array_keys(self::links($view->grid), $id, true), array_keys($changes));
        $spec = $stops ? null : new RecurrenceSpec($recurrence->rhythm(), $recurrence->until);

        return $this->writer->saveRecurrence($view->date, $view->version, $changes, $spec, new SeenRecurrence($recurrence->id, $recurrence->rhythm()->weekdays, $recurrence->until))->day;
    }

    /**
     * Les récurrences dont le geste peut changer les fois suivantes, et ce qu'il change d'elles :
     * sur leur fois ce jour-là, ou du même contenu qu'elles. Comme à l'écran, il efface toute sa
     * fois, posée en entier ou en partie, raccourcit une fois entière, réécrit toute sa fois, ou
     * allonge une fois entière d'un contenu identique au sien (RecurrenceReshape) ; un de ses
     * morceaux change la fois entière (otherPieces). Ailleurs — un autre contenu sur une partie
     * d'elle, un effacement au milieu, un déplacement —, il ne change que cette fois, sans
     * question. L'écran pose les siennes à part (assets/day/recurrenceDraft.ts) : les cas de
     * tests/cases/questions.json éprouvent les deux, écarts voulus compris.
     *
     * @param array<int, ?SlotContent> $changes
     * @param list<int>                $named   tous les quarts d'heure du geste, ceux réécrits tels quels compris
     *
     * @return array<string, array<int, ?SlotContent>>
     */
    private static function following(DayView $view, array $changes, array $named): array
    {
        $links = self::links($view->grid);
        $following = [];
        foreach ($view->recurrences as $id => $recurrence) {
            $occurrence = array_keys($links, $id, true);
            $own = array_filter($changes, static fn (?SlotContent $content, int $start): bool => \in_array($start, $occurrence, true) || true === $content?->equals($recurrence->content()), \ARRAY_FILTER_USE_BOTH);
            $own += self::otherPieces($occurrence, $own, $named, $recurrence->content());
            $entire = $occurrence === $recurrence->quarters();
            $covers = [] === array_diff($occurrence, array_keys($own));
            $reshaped = null !== RecurrenceReshape::hoursAfter($recurrence, $own);
            $asks = match (true) {
                [] === $own => false,
                // L'effacer, ou la raccourcir.
                self::erases($own) => $covers || $entire && $reshaped,
                // Réécrire toute sa fois d'un autre contenu.
                [] === array_diff(array_keys($own), $occurrence) => $covers && null !== RecurrenceReshape::oneContent($own),
                // L'allonger de son propre contenu : ce qui est réécrit tel quel ne compte pas.
                default => $entire && $reshaped && [] === array_diff(array_keys($own), array_keys(array_filter($own, static fn (?SlotContent $content): bool => true === $content?->equals($recurrence->content())))),
            };
            if ($asks) {
                $following[$id] = $own;
            }
        }

        return $following;
    }

    /**
     * Ce que deviennent les autres morceaux d'une fois que d'autres saisies coupent, quand le
     * geste en change un en entier : la même chose que lui, s'il le réécrit de son ticket, ou
     * s'il l'efface et ne nomme rien d'autre — sinon, le morceau se déplace, ou toute une plage
     * se vide. Rien pour une partie de morceau, ni si le geste nomme un autre morceau, même pour
     * le garder tel quel, ni pour un autre ticket, posé par-dessus : le client nomme une plage,
     * pas un bloc.
     *
     * @param list<int>                $occurrence
     * @param array<int, ?SlotContent> $own        ce que le geste change de cette récurrence
     * @param list<int>                $named      tous les quarts d'heure du geste
     *
     * @return array<int, ?SlotContent>
     */
    private static function otherPieces(array $occurrence, array $own, array $named, SlotContent $posed): array
    {
        $changed = array_keys($own);
        $written = RecurrenceReshape::oneContent($own);
        $follow = match (true) {
            [] === $own, [] !== array_diff($changed, $occurrence) => false,
            self::erases($own) => $named === $changed && RecurrenceReshape::oneRange($changed),
            default => null !== $written && $written->ticket === $posed->ticket,
        };
        $others = array_diff($occurrence, $changed);
        // Un autre quart d'heure de la fois qui touche ceux du geste : il ne change qu'une partie du morceau.
        $beside = array_merge(...array_map(static fn (int $start): array => [$start - Quarter::MINUTES, $start + Quarter::MINUTES], $changed));

        return $follow && [] === array_intersect($others, [...$named, ...$beside]) ? array_fill_keys($others, $written) : [];
    }

    /**
     * Les quarts d'heure dont le geste recouvre le ticket d'un autre ticket, ou d'une pause.
     *
     * @param array<int, ?SlotContent> $changes
     *
     * @return list<int>
     */
    private static function replaced(Grid $grid, array $changes): array
    {
        return array_keys(array_filter($changes, static function (?SlotContent $content, int $start) use ($grid): bool {
            $shown = $grid->contentAt($start);

            return null !== $content && true === $shown?->isWork() && $content->ticket !== $shown->ticket;
        }, \ARRAY_FILTER_USE_BOTH));
    }

    /**
     * La récurrence de chaque quart d'heure qu'une récurrence pose, ou prévoit.
     *
     * @return array<int, string>
     */
    private static function links(Grid $grid): array
    {
        $links = [];
        foreach (Quarter::between(Quarter::FIRST, Quarter::DAY_END) as $start) {
            $link = $grid->linkAt($start);
            if (null !== $link) {
                $links[$start] = $link;
            }
        }

        return $links;
    }

    /**
     * Ces seuls quarts d'heure de la grille.
     *
     * @param list<int> $starts
     */
    private static function part(Grid $grid, array $starts): Grid
    {
        $quarters = [];
        $links = [];
        foreach ($starts as $start) {
            $content = $grid->contentAt($start);
            if (null !== $content) {
                $quarters[$start] = $content;
                $link = $grid->linkAt($start);
                if (null !== $link) {
                    $links[$start] = $link;
                }
            }
        }

        return Grid::of($quarters, $links);
    }

    /**
     * Le geste ne fait qu'effacer.
     *
     * @param array<int, ?SlotContent> $changes
     */
    private static function erases(array $changes): bool
    {
        return [] === array_filter($changes, static fn (?SlotContent $content): bool => null !== $content);
    }

    private static function same(?SlotContent $shown, ?SlotContent $content): bool
    {
        return null === $shown ? null === $content : null !== $content && $content->equals($shown);
    }
}
