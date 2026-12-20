<?php

namespace App\Mcp;

use App\Api\ApiError;
use App\Api\Refusal;
use App\Day\DayReader;
use App\Day\DayView;
use App\Day\UserCalendar;
use App\Recurrence\RecurrenceRefused;
use Symfony\Component\Validator\ConstraintViolationListInterface;

/**
 * Ce que chaque jour d'un geste répond au client MCP — fait, refusé, ou question —, avec la
 * journée telle qu'elle est ; et la version du jour que tout geste porte.
 *
 * @phpstan-type Refused list<array{field: ?string, message: string}>
 */
final readonly class DayAnswers
{
    /** Le schéma des deux champs que chaque jour d'un geste porte. */
    public const array DATE = ['type' => 'string', 'pattern' => '^\d{4}-\d{2}-\d{2}$', 'description' => 'The day, as "YYYY-MM-DD" in the user\'s calendar.'];

    public const array VERSION = ['type' => 'integer', 'minimum' => 0, 'description' => 'The day\'s "version", as read_days gave it.'];

    private const string STALE = 'La journée a changé depuis sa lecture : relisez-la d\'abord.';

    public function __construct(
        private DayReader $reader,
        private UserCalendar $calendar,
    ) {
    }

    /**
     * La journée telle que le client l'a lue ; sinon, la réponse qui la refuse : un jour hors du
     * calendrier, ou changé depuis sa lecture.
     *
     * @return DayView|array<string, mixed>
     */
    public function seen(string $date, int|float $version): DayView|array
    {
        $day = $this->calendar->open($date);
        if (null === $day) {
            return ['date' => $date, 'status' => 'refused', 'refusals' => [['field' => 'date', 'message' => 'Ce jour n\'existe pas au calendrier, ou tombe après la fin du mois prochain.']]];
        }
        $view = $this->reader->view($day);

        return $view->version === self::integer($version) ? $view : $this->refused($view, [['field' => 'version', 'message' => self::STALE]]);
    }

    /**
     * @param array<string, mixed> $more
     *
     * @return array<string, mixed>
     */
    public function of(DayView $view, string $status, array $more = []): array
    {
        return ['date' => $view->date->format('Y-m-d'), 'status' => $status] + $more + ['day' => DayReport::of($view, $this->calendar->today())];
    }

    /**
     * @param Refused $refusals
     *
     * @return array<string, mixed>
     */
    public function refused(DayView $view, array $refusals): array
    {
        return $this->of($view, 'refused', ['refusals' => $refusals]);
    }

    /**
     * Le refus d'un geste que le serveur a jugé, sur la journée relue : elle a pu changer.
     *
     * @return array<string, mixed>
     */
    public function refusal(\DateTimeImmutable $date, Refusal $refusal): array
    {
        // Ceux de l'envoi n'ont pas de message : l'écran éteint le bouton avant, ou le dit lui-même.
        return $this->refused($this->reader->view($date), [['field' => $refusal->field, 'message' => match ($refusal->error) {
            ApiError::Stale => self::STALE,
            ApiError::Nothing => 'Rien à envoyer pour ce jour.',
            ApiError::Sending => 'Un envoi de cette journée est déjà en cours.',
            ApiError::Unlinked => 'DayTrack n\'est pas relié à Jira : l\'utilisateur le relie dans les réglages de DayTrack.',
            default => $refusal instanceof RecurrenceRefused ? $refusal->pageless() : $refusal->getMessage(),
        }]]);
    }

    /**
     * Les refus du validateur, sous leur champ.
     *
     * @return Refused
     */
    public static function violations(ConstraintViolationListInterface $violations): array
    {
        $refusals = [];
        foreach ($violations as $violation) {
            $refusals[] = ['field' => '' === $violation->getPropertyPath() ? null : $violation->getPropertyPath(), 'message' => (string) $violation->getMessage()];
        }

        return $refusals;
    }

    /** Un entier du schéma JSON, que PHP lit en nombre à virgule s'il s'écrit 0.0 ; null s'il ne tient pas dans un entier. */
    public static function integer(int|float $value): ?int
    {
        return \is_int($value) ? $value : (is_finite($value) && floor($value) === $value && abs($value) < \PHP_INT_MAX ? (int) $value : null);
    }
}
