<?php

namespace App\Mcp;

use App\Day\DayReader;
use App\Day\SpelledDay;
use App\Day\UserCalendar;
use Mcp\Capability\Attribute\McpTool;
use Mcp\Capability\Attribute\Schema;
use Mcp\Schema\ToolAnnotations;
use Symfony\Component\Clock\ClockInterface;

/**
 * Les journées de l'utilisateur pour son client MCP, lues par le même DayReader que la page :
 * fois prévues des récurrences comprises, que la base ne contient pas.
 */
final readonly class DayTools
{
    /** Un mois d'un coup, au plus. */
    public const int DAYS_MAX = 31;

    public function __construct(
        private DayReader $reader,
        private UserCalendar $calendar,
        private ClockInterface $clock,
    ) {
    }

    /**
     * @return array{date: string, day: string, time: string}
     */
    #[McpTool(
        name: 'get_today',
        description: 'Today\'s date and time for the user, in their time zone. Call it before counting relative dates such as "yesterday" or "last Monday".',
        annotations: new ToolAnnotations(readOnlyHint: true, openWorldHint: false),
    )]
    #[Schema(additionalProperties: false)]
    public function today(): array
    {
        // Un seul instant : lu deux fois, minuit passerait entre la date et l'heure.
        $now = $this->calendar->local($this->clock->now());

        return ['date' => $now->format('Y-m-d'), 'day' => SpelledDay::of($now), 'time' => $now->format('H:i')];
    }

    /**
     * @param list<string> $dates
     *
     * @return array{days: list<array<string, mixed>>}
     */
    #[McpTool(
        name: 'read_days',
        description: 'Reads the user\'s days as DayTrack shows them: their blocks of time on the 07:00-20:00 grid, with ticket, Jira title and comment; the gaps between the first and the last block; the objective and the figures in minutes (worked, remaining, balance, projected end today); and, in "send", whether the day was sent to Jira and what became of each ticket, as send_days explains. Its "version" is what a change of the day needs. A non-working day ("working": false) has no objective; a day whose objective was set to 0h00 ("declaredOff") is a day off. A block placed by a recurrence, planned ones of future days included, carries its rule in "recurrence", as set_recurrence explains.',
        annotations: new ToolAnnotations(readOnlyHint: true, openWorldHint: false),
    )]
    #[Schema(additionalProperties: false)]
    public function readDays(
        #[Schema(description: 'The days to read, as "YYYY-MM-DD" in the user\'s calendar: any past day, up to the last day of next month.', items: ['type' => 'string', 'pattern' => '^\d{4}-\d{2}-\d{2}$'], minItems: 1, maxItems: self::DAYS_MAX)]
        array $dates,
    ): array {
        $days = [];
        $today = $this->calendar->today();
        foreach (array_values(array_unique($dates)) as $value) {
            $date = $this->calendar->open($value);
            $days[] = null === $date
                ? ['date' => $value, 'refused' => 'Ce jour n\'existe pas au calendrier, ou tombe après la fin du mois prochain.']
                : DayReport::of($this->reader->view($date), $today);
        }

        return ['days' => $days];
    }
}
