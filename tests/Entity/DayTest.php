<?php

namespace App\Tests\Entity;

use App\Day\Block;
use App\Day\Quarter;
use App\Day\SlotContent;
use App\Day\UserCalendar;
use App\Entity\Day;
use App\Entity\Recurrence;
use App\Recurrence\Rhythm;
use App\Tests\Support\ReadsJson;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Ce qu'un geste fait des fois d'une journée : il détache la fois entière d'une récurrence
 * qu'il touche, et un objectif à 0h00 retire celles qui y vont encore. Le navigateur rejoue
 * les mêmes cas (tests/front/grid/recurrence.test.ts, tests/front/day/dayClosure.test.ts).
 */
final class DayTest extends TestCase
{
    use ReadsJson;

    /**
     * @param array<mixed> $case
     */
    #[DataProvider('detachCases')]
    public function testDetacherUneFoisDesCasPartagesAvecLeNavigateur(array $case): void
    {
        $recurrences = self::recurrences([]);
        $day = self::dayOf('2026-10-06', self::listAt($case, 'slots'), $recurrences);

        $day->change(...self::changes(self::listAt($case, 'changes'), $recurrences));

        self::assertSame(self::at($case, 'blocks'), self::blocksOf($day, $recurrences));
    }

    /**
     * @param array<mixed> $case
     */
    #[DataProvider('dayOffCases')]
    public function testCeQuUnObjectifA0h00RetireDesCasPartagesAvecLeNavigateur(array $case): void
    {
        $recurrences = self::recurrences(self::arrayAt($case, 'until'));
        $day = self::dayOf(self::stringAt($case, 'date'), self::listAt($case, 'slots'), $recurrences);

        $day->withdrawOccurrences();

        self::assertSame(self::at($case, 'blocks'), self::blocksOf($day, $recurrences));
    }

    /**
     * @return iterable<string, array{array<mixed>}>
     */
    public static function detachCases(): iterable
    {
        return self::casesOf('recurrence-rules.json', 'detach');
    }

    /**
     * @return iterable<string, array{array<mixed>}>
     */
    public static function dayOffCases(): iterable
    {
        return self::casesOf('recurrence-rules.json', 'dayOff');
    }

    /**
     * Les récurrences que les cas nomment, chacune avec la fin que $until lui donne.
     *
     * @param array<mixed> $until
     *
     * @return array<string, Recurrence>
     */
    private static function recurrences(array $until): array
    {
        $first = self::date('2026-10-01');
        $recurrences = [];
        foreach (['a', 'b', 'c'] as $name) {
            $end = $until[$name] ?? null;
            self::assertTrue(null === $end || \is_string($end));
            $recurrences[$name] = new Recurrence(SlotContent::pause(), Quarter::FIRST, Quarter::DAY_END, Rhythm::weekly([1, 2, 3, 4, 5, 6, 7]), $first, null === $end ? null : self::date($end), $first);
        }

        return $recurrences;
    }

    /**
     * @param list<array<mixed>>        $slots
     * @param array<string, Recurrence> $recurrences
     */
    private static function dayOf(string $date, array $slots, array $recurrences): Day
    {
        $day = new Day(self::date($date), 450);
        $day->change(...self::changes($slots, $recurrences));

        return $day;
    }

    /**
     * Chaque plage posée quart d'heure par quart d'heure, par la récurrence qu'elle nomme en
     * sixième ; début et fin seuls l'effacent.
     *
     * @param list<array<mixed>>        $ranges
     * @param array<string, Recurrence> $recurrences
     *
     * @return array{array<int, ?SlotContent>, array<int, Recurrence>}
     */
    private static function changes(array $ranges, array $recurrences): array
    {
        $changes = [];
        $links = [];
        foreach ($ranges as $range) {
            $content = match ($range[2] ?? null) {
                null => null,
                'pause' => SlotContent::pause(),
                default => SlotContent::work(self::stringAt($range, 3), self::nullableString($range[4])),
            };
            foreach (Quarter::between(self::quarter($range, 0), self::quarter($range, 1)) as $start) {
                $changes[$start] = $content;
                if (isset($range[5])) {
                    $links[$start] = $recurrences[self::stringAt($range, 5)];
                }
            }
        }

        return [$changes, $links];
    }

    /**
     * Ses blocs, chacun nommé par la récurrence qui l'a posé, comme l'écrivent les cas.
     *
     * @param array<string, Recurrence> $recurrences
     *
     * @return list<list<?string>>
     */
    private static function blocksOf(Day $day, array $recurrences): array
    {
        $names = array_flip(array_map(static fn (Recurrence $recurrence): string => $recurrence->id->toRfc4122(), $recurrences));

        return array_map(static fn (Block $block): array => [
            Quarter::format($block->start),
            Quarter::format($block->end),
            $block->content->kind->value,
            $block->content->ticket,
            $block->content->comment,
            ...(null === $block->recurrence ? [] : [$names[$block->recurrence]]),
        ], $day->grid()->blocks());
    }

    /**
     * @param array<mixed> $range
     */
    private static function quarter(array $range, int $at): int
    {
        return Quarter::parse(self::stringAt($range, $at)) ?? throw new \LogicException('Une heure était attendue.');
    }

    private static function nullableString(mixed $value): ?string
    {
        self::assertTrue(null === $value || \is_string($value));

        return $value;
    }

    private static function date(string $date): \DateTimeImmutable
    {
        return UserCalendar::date($date) ?? throw new \LogicException($date.' n\'est pas une date.');
    }
}
