<?php

namespace App\Mcp;

use App\Api\ApiError;
use App\Api\Input\HabitualObjectiveInput;
use App\Api\Refusal;
use App\Settings\HabitualObjectives;
use App\Settings\Tint;
use App\Settings\UserSettings;
use Mcp\Capability\Attribute\McpTool;
use Mcp\Capability\Attribute\Schema;
use Mcp\Schema\ToolAnnotations;
use Symfony\Component\Uid\Uuid;
use Symfony\Component\Validator\Validator\ValidatorInterface;

/**
 * Les réglages de la page, pour le client MCP, par ses objets d'entrée et ses services :
 * l'objectif habituel de chaque jour de la semaine, les jours travaillés, la teinte des types.
 * Jamais la liaison à Jira ni son jeton, qui restent à la page.
 */
final readonly class SettingsTools
{
    /** Le jour de la semaine, comme l'adresse de la page le borne. */
    private const array WEEKDAY = ['type' => 'integer', 'minimum' => 1, 'maximum' => 7, 'description' => '1 for Monday to 7 for Sunday.'];

    /** Une semaine de réglages d'un coup : chaque changement tient le verrou à son tour. */
    private const int CHANGES_MAX = 7;

    public function __construct(
        private UserSettings $settings,
        private HabitualObjectives $objectives,
        private ValidatorInterface $validator,
    ) {
    }

    /**
     * @return array<string, mixed>
     */
    #[McpTool(
        name: 'read_settings',
        description: 'Reads the user\'s settings, as DayTrack\'s settings page shows them: "objectives", the habitual objective of each weekday in minutes, from Monday to Sunday, that a day follows unless its objective was set for it; "workingDays", the worked weekdays, 1 for Monday to 7 for Sunday; "issueTypes", the Jira ticket types met so far, with their "id" and "color"; and "colors", those a type can take. The link to Jira is not among them.',
        annotations: new ToolAnnotations(readOnlyHint: true, openWorldHint: false),
    )]
    #[Schema(additionalProperties: false)]
    public function read(): array
    {
        return $this->current();
    }

    /**
     * @param ?list<array{weekday: int|float, objective: int|float}> $objectives
     * @param ?list<array{weekday: int|float, worked: bool}>         $workingDays
     * @param ?list<array{type: string, color: string}>              $typeColors
     *
     * @return array<string, mixed>
     */
    #[McpTool(
        name: 'change_settings',
        description: 'Changes the user\'s settings, as on DayTrack\'s settings page, each change on its own: "objectives", the habitual objective of a weekday, in minutes by quarter hours; "workingDays", whether a weekday is worked; "typeColors", the color of a ticket type, one of the "colors" of read_settings; at most 7 of each. Never the link to Jira nor its token: the user changes them on the settings page. A new objective holds for today and the days to come of that weekday, even started ones, but not for a day whose objective was set for it; a past day keeps its own once entered, and follows while empty. "followed" lists the started days that took it, "kept" those that keep their own: tell the user both. A weekday no longer worked is never marked incomplete, its empty days are closed, and recurrences place nothing on it; what is entered stays, and its objective waits for it to be worked again. Tell the user so before, unless they already know. Each change answers for itself: "done", or "refused" with why and nothing written. Then "before", the settings as they were, to undo, and "settings", as they are now.',
        annotations: new ToolAnnotations(destructiveHint: true, idempotentHint: true, openWorldHint: false),
    )]
    #[Schema(additionalProperties: false)]
    public function change(
        #[Schema(definition: ['type' => 'array', 'maxItems' => self::CHANGES_MAX, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['weekday', 'objective'], 'properties' => ['weekday' => self::WEEKDAY, 'objective' => ['type' => 'integer', 'description' => 'In minutes, by quarter hours.']]]])]
        ?array $objectives = null,
        #[Schema(definition: ['type' => 'array', 'maxItems' => self::CHANGES_MAX, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['weekday', 'worked'], 'properties' => ['weekday' => self::WEEKDAY, 'worked' => ['type' => 'boolean']]]])]
        ?array $workingDays = null,
        #[Schema(definition: ['type' => 'array', 'maxItems' => self::CHANGES_MAX, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['type', 'color'], 'properties' => ['type' => ['type' => 'string', 'description' => 'The type\'s "id".'], 'color' => ['type' => 'string']]]])]
        ?array $typeColors = null,
    ): array {
        return [
            'before' => $this->current(),
            'objectives' => array_map($this->objective(...), $objectives ?? []),
            'workingDays' => array_map($this->workingDay(...), $workingDays ?? []),
            'typeColors' => array_map($this->typeColor(...), $typeColors ?? []),
            'settings' => $this->current(),
        ];
    }

    /**
     * @param array{weekday: int|float, objective: int|float} $entry
     *
     * @return array<string, mixed>
     */
    private function objective(array $entry): array
    {
        $objective = DayAnswers::integer($entry['objective']);
        $refused = null === $objective
            ? [['field' => 'objective', 'message' => 'Un objectif se compte en minutes entières.']]
            : DayAnswers::violations($this->validator->validate(new HabitualObjectiveInput($objective)));
        if (null === $objective || [] !== $refused) {
            return $entry + ['status' => 'refused', 'refusals' => $refused];
        }
        // Le schéma le borne de 1 à 7 : il tient dans un entier.
        $days = $this->objectives->set((int) $entry['weekday'], $objective);

        return $entry + [
            'status' => 'done',
            'followed' => array_map(static fn (\DateTimeImmutable $date): string => $date->format('Y-m-d'), $days['followed']),
            'kept' => array_map(static fn (\DateTimeImmutable $date): string => $date->format('Y-m-d'), $days['kept']),
        ];
    }

    /**
     * @param array{weekday: int|float, worked: bool} $entry
     *
     * @return array<string, mixed>
     */
    private function workingDay(array $entry): array
    {
        // Le schéma le borne de 1 à 7 : il tient dans un entier.
        $this->settings->setWorkingDay((int) $entry['weekday'], $entry['worked']);

        return $entry + ['status' => 'done'];
    }

    /**
     * @param array{type: string, color: string} $entry
     *
     * @return array<string, mixed>
     */
    private function typeColor(array $entry): array
    {
        $tint = Tint::tryFrom($entry['color']);
        if (null === $tint) {
            return $entry + ['status' => 'refused', 'refusals' => [['field' => 'color', 'message' => 'Cette teinte n\'existe pas : choisissez-en une des réglages.']]];
        }

        try {
            // Un identifiant mal formé ne désigne aucun type, comme celui d'un type disparu.
            $this->settings->recolor(Uuid::isValid($entry['type']) ? Uuid::fromString($entry['type']) : throw new Refusal(ApiError::NotFound), $tint);
        } catch (Refusal) {
            return $entry + ['status' => 'refused', 'refusals' => [['field' => 'type', 'message' => 'Ce type n\'existe pas : relisez les réglages.']]];
        }

        return $entry + ['status' => 'done'];
    }

    /**
     * @return array<string, mixed>
     */
    private function current(): array
    {
        return $this->settings->toArray() + ['colors' => array_map(static fn (Tint $tint): string => $tint->value, Tint::cases())];
    }
}
