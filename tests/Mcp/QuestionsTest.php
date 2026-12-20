<?php

namespace App\Tests\Mcp;

use App\Day\Quarter;
use App\Day\SlotContent;
use App\Mcp\DayWriteTools;
use App\Recurrence\Rhythm;
use App\Tests\Support\DayApi;
use App\Tests\Support\RandomSuite;
use App\Tests\Support\RecurrenceApi;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Random\Randomizer;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\Uid\Uuid;

/**
 * Les questions que les outils du client MCP posent avant un geste, sur les cas que l'écran
 * rejoue aussi (tests/front/day/questions.test.ts, tests/front/day/dayClosure.test.ts) : un
 * écart se dit dans le cas, avec sa raison, ou fait échouer l'un des deux. Les outils sont
 * appelés directement, à l'heure des cas ; McpWriteTest les joue par le client.
 */
final class QuestionsTest extends WebTestCase
{
    use DayApi;
    use RandomSuite;
    use RecurrenceApi;

    /**
     * @param array<mixed> $case
     */
    #[DataProvider('cases')]
    public function testUnGesteDemandeCommeALEcranSaufEcartEcrit(array $case): void
    {
        // Given
        $date = self::stringAt($case, 'date');
        $names = $this->fill($date, self::listAt($case, 'slots'), self::listAt($case, 'recurrences'));
        $version = self::intAt($this->day($date), 'version');
        if (isset($case['objective'])) {
            $version = self::intAt($this->putObjective($version, self::intAt($case, 'objective'), $date)[1], 'version');
        }
        $expected = self::arrayAt($case + ['mcp' => []], 'mcp') + $case;
        $gesture = ['date' => $date, 'version' => $version, 'changes' => array_map(self::change(...), self::listAt($case, 'changes'))];

        // When : sans réponse, puis « cette fois seulement ». Un geste sans question est déjà
        // écrit : le second, sur l'ancienne version, se refuse.
        $answer = $this->tools()->changeBlocks([$gesture]);
        $this->tools()->changeBlocks([$gesture + ['replace' => true, 'scope' => 'once', 'open' => true]]);

        // Then
        self::assertSame(self::at($expected, 'questions'), array_map(
            static fn (array $question): string => self::stringAt($question, 'closed' === $question['question'] ? 'reason' : 'question'),
            self::questions($answer),
        ));
        self::assertSame(self::at($expected, 'once'), $this->ranges($date, $names));
    }

    /**
     * @return iterable<string, array{array<mixed>}>
     */
    public static function cases(): iterable
    {
        return self::casesOf('questions.json', 'cases');
    }

    /**
     * @param array<mixed> $case
     */
    #[DataProvider('dayOffCases')]
    public function testUnObjectifA0h00AnnonceCeQuIlRetireDesCasPartagesAvecLEcran(array $case): void
    {
        // Given : les blocs posés par leur récurrence, puis sa fin changée depuis un autre jour.
        $date = self::stringAt($case, 'date');
        $slots = self::listAt($case, 'slots');
        $names = $this->fill($date, array_values(array_filter($slots, static fn (array $slot): bool => !isset($slot[5]))), array_values(array_filter($slots, static fn (array $slot): bool => isset($slot[5]))));
        $this->day($date);
        foreach (self::arrayAt($case, 'until') as $name => $until) {
            $this->connection()->executeStatement('UPDATE recurrence SET until = ? WHERE id = ?', [$until, Uuid::fromString((string) array_search($name, $names, true))->toBinary()]);
        }
        static::getContainer()->get(EntityManagerInterface::class)->clear();
        $version = self::intAt($this->day($date), 'version');

        // When
        $answer = $this->tools()->setObjectives([['date' => $date, 'version' => $version, 'objective' => 0]]);

        // Then : ce qui ne reste pas.
        $withdrawn = array_filter($slots, static fn (array $slot): bool => !\in_array($slot, self::listAt($case, 'blocks'), true));
        self::assertSame(
            array_map(static fn (array $slot): array => \array_slice($slot, 0, 5), array_values($withdrawn)),
            array_merge(...array_map(static fn (array $question): array => array_map(self::range(...), self::listAt($question, 'blocks')), self::questions($answer))),
        );
    }

    /**
     * @return iterable<string, array{array<mixed>}>
     */
    public static function dayOffCases(): iterable
    {
        return self::casesOf('recurrence-rules.json', 'dayOff');
    }

    /**
     * Le client et la page changent tour à tour des jours à venir où deux récurrences se posent
     * autour de saisies tirées au hasard. Chaque quart d'heure nommé prend ce que le geste y
     * écrit ; un autre ne change que par la question d'une récurrence, sans perdre son ticket,
     * sauf l'autre morceau d'un bloc dont le geste efface un morceau, et rien d'autre.
     */
    public function testDesGestesTiresAuHasardNeChangentQueCeQuIlsNommentOuAnnoncent(): void
    {
        // Given
        $random = $this->randomizer();
        $dates = array_map(static fn (int $day): string => new \DateTimeImmutable('2026-10-07')->modify(\sprintf('+%d weekdays', $day))->format('Y-m-d'), range(0, 35));
        foreach ($dates as $date) {
            $this->write(0, self::entries(self::drawn($random, [])), $date);
        }
        $this->storeRecurrence(SlotContent::work('OPS-12', 'Daily'), '09:00', '10:30', Rhythm::weekly([1, 2, 3, 4, 5]), '2026-10-05');
        $this->storeRecurrence(SlotContent::pause(), '11:30', '12:30', Rhythm::weekly([1, 2, 3, 4, 5]), '2026-10-05');

        foreach ($dates as $date) {
            foreach (['client', 'page', 'client'] as $author) {
                $day = $this->day($date);
                $before = self::quarters($day);
                $gesture = self::drawn($random, self::listAt($day, 'blocks'));
                $entry = ['date' => $date, 'version' => self::intAt($day, 'version'), 'changes' => self::entries($gesture)];

                // When
                $questions = [];
                if ('page' === $author) {
                    $this->write($entry['version'], $entry['changes'], $date);
                } else {
                    $questions = array_column(self::questions($this->tools()->changeBlocks([$entry])), 'question');
                }
                if ([] !== $questions) {
                    self::assertSame($day, $this->day($date), 'Une question n\'écrit rien.');
                    self::assertSame([], self::questions($this->tools()->changeBlocks([$entry + ['replace' => true, 'scope' => 'once']])));
                }

                // Then : un créneau vidé, à venir, peut être repris par la récurrence qui l'attendait.
                $changed = $this->day($date);
                $after = self::quarters($changed);
                $context = json_encode(['par' => $author, 'avant' => $before, 'geste' => $gesture, 'après' => $after], \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_UNICODE);
                $retaken = array_diff_key(self::recurring($changed), self::recurring($day), array_filter($gesture));
                self::assertSame(array_filter($gesture), array_diff_key(array_intersect_key($after, $gesture), $retaken), $context);
                self::assertSame([], array_diff_key($after, $before, $gesture), $context);
                $moved = array_filter(array_diff_key($before, $gesture), static fn (array $content, string $start): bool => ($after[$start] ?? null) !== $content, \ARRAY_FILTER_USE_BOTH);
                self::assertTrue([] === $moved || \in_array('scope', $questions, true), $context);
                $lost = array_filter($moved, static fn (array $content, string $start): bool => ($after[$start][1] ?? '') !== $content[1], \ARRAY_FILTER_USE_BOTH);
                self::assertSame([], array_diff_key($lost, self::otherPieces($gesture, $day)), $context);
            }
        }
    }

    /**
     * La journée d'un cas : ce qui y est saisi, puis ses récurrences, nées la semaine d'avant,
     * qui s'y posent autour ou s'y prévoient.
     *
     * @param list<array<mixed>> $slots
     * @param list<array<mixed>> $recurrences
     *
     * @return array<string, string> le nom de chaque récurrence dans les cas, par son identifiant
     */
    private function fill(string $date, array $slots, array $recurrences): array
    {
        if ([] !== $slots) {
            $this->write(0, array_map(self::change(...), $slots), $date);
        }
        $names = [];
        foreach ($recurrences as $range) {
            $change = self::change($range);
            $content = null === $change['ticket'] ? SlotContent::pause() : SlotContent::work($change['ticket'], $change['comment']);
            $day = new \DateTimeImmutable($date);
            $id = $this->storeRecurrence($content, $change['start'], $change['end'], Rhythm::weekly([(int) $day->format('N')]), $day->modify('-7 days')->format('Y-m-d'));
            $names[$id] = self::stringAt($range, 5);
        }

        return $names;
    }

    /**
     * Un geste tiré au hasard : une ou deux plages, des blocs entiers de la journée ou des quarts
     * d'heure quelconques, chacune d'un contenu, ou vidée.
     *
     * @param list<array<mixed>> $blocks
     *
     * @return array<string, ?array{string, ?string, ?string}> par le début de chaque quart d'heure
     */
    private static function drawn(Randomizer $random, array $blocks): array
    {
        // Vider et changer un commentaire, plus souvent : ce sont eux qui emportent un autre morceau.
        $long = ['work', 'OPS-12', 'Daily long'];
        $contents = [null, null, null, $long, $long, ['work', 'OPS-12', 'Daily'], ['work', 'SHOP-482', null], ['pause', null, null]];
        $gesture = [];
        foreach (range(1, $random->getInt(1, 2)) as $ignored) {
            $start = 525 + 15 * $random->getInt(0, 15);
            $end = $start + 15 * $random->getInt(1, 3);
            if ([] !== $blocks && 0 < $random->getInt(0, 5)) {
                $block = $blocks[$random->getInt(0, \count($blocks) - 1)];
                [$start, $end] = [Quarter::parse(self::stringAt($block, 'start')) ?? 0, Quarter::parse(self::stringAt($block, 'end')) ?? 0];
            }
            $content = $contents[$random->getInt(0, \count($contents) - 1)];
            foreach (Quarter::between($start, $end) as $quarter) {
                $gesture[Quarter::format($quarter)] = $content;
            }
        }
        ksort($gesture);

        return $gesture;
    }

    /**
     * @param array<string, ?array{string, ?string, ?string}> $gesture
     *
     * @return list<array{start: string, end: string, kind: string, ticket: ?string, comment: ?string}>
     */
    private static function entries(array $gesture): array
    {
        return array_map(
            static fn (string $start, ?array $content): array => self::change([$start, Quarter::format((Quarter::parse($start) ?? 0) + Quarter::MINUTES), ...($content ?? [])]),
            array_keys($gesture),
            $gesture,
        );
    }

    /**
     * Ce que contient chaque quart d'heure d'un jour, par son début.
     *
     * @param array<mixed> $day
     *
     * @return array<string, array{string, ?string, ?string}>
     */
    private static function quarters(array $day): array
    {
        $quarters = [];
        foreach (self::listAt($day, 'blocks') as $block) {
            foreach (Quarter::between(Quarter::parse(self::stringAt($block, 'start')) ?? 0, Quarter::parse(self::stringAt($block, 'end')) ?? 0) as $quarter) {
                $change = self::change([...self::range($block)]);
                $quarters[Quarter::format($quarter)] = [$change['kind'], $change['ticket'], $change['comment']];
            }
        }

        return $quarters;
    }

    /**
     * Les quarts d'heure d'un bloc qui revient dont le geste efface un morceau, en entier, et ne
     * nomme rien d'autre ; aucun sinon.
     *
     * @param array<string, ?array{string, ?string, ?string}> $gesture
     * @param array<mixed>                                    $day
     *
     * @return array<string, string>
     */
    private static function otherPieces(array $gesture, array $day): array
    {
        $pieces = array_filter(
            self::listAt($day, 'blocks'),
            static fn (array $block): bool => null !== $block['recurrence'] && array_keys($gesture) === array_keys(self::quarters(['blocks' => [$block]])),
        );
        $erased = [] === array_filter($gesture) ? array_column($pieces, 'recurrence') : [];

        return array_filter(self::recurring($day), static fn (string $recurrence): bool => \in_array($recurrence, $erased, true));
    }

    /**
     * La récurrence de chaque quart d'heure d'un jour qu'une d'elles pose, ou prévoit.
     *
     * @param array<mixed> $day
     *
     * @return array<string, string>
     */
    private static function recurring(array $day): array
    {
        $recurring = [];
        foreach (self::listAt($day, 'blocks') as $block) {
            if (null !== $block['recurrence']) {
                $recurring += array_fill_keys(array_keys(self::quarters(['blocks' => [$block]])), self::stringAt($block, 'recurrence'));
            }
        }

        return $recurring;
    }

    /**
     * Une plage des cas, telle que la page et le client MCP l'écrivent ; début et fin seuls
     * l'effacent.
     *
     * @param array<mixed> $range
     *
     * @return array{start: string, end: string, kind: string, ticket: ?string, comment: ?string}
     */
    private static function change(array $range): array
    {
        [$start, $end, $kind, $ticket, $comment] = $range + [2 => 'empty', 3 => null, 4 => null];
        self::assertIsString($start);
        self::assertIsString($end);
        self::assertIsString($kind);
        self::assertTrue((null === $ticket || \is_string($ticket)) && (null === $comment || \is_string($comment)));

        return ['start' => $start, 'end' => $end, 'kind' => $kind, 'ticket' => $ticket, 'comment' => $comment];
    }

    /**
     * Les blocs d'un jour, écrits comme dans les cas.
     *
     * @param array<string, string> $names
     *
     * @return list<list<mixed>>
     */
    private function ranges(string $date, array $names): array
    {
        return array_map(
            static fn (array $block): array => [...self::range($block), ...(null === $block['recurrence'] ? [] : [$names[self::stringAt($block, 'recurrence')]])],
            self::listAt($this->day($date), 'blocks'),
        );
    }

    /**
     * @param array<mixed> $block
     *
     * @return list<mixed>
     */
    private static function range(array $block): array
    {
        return array_map(static fn (string $key): mixed => self::at($block, $key), ['start', 'end', 'kind', 'ticket', 'comment']);
    }

    /**
     * Les questions du seul jour demandé, aucune s'il est fait ; jamais un refus.
     *
     * @param array<mixed> $answer
     *
     * @return list<array<mixed>>
     */
    private static function questions(array $answer): array
    {
        $day = self::arrayAt($answer, 'days', 0);
        self::assertNotSame('refused', $day['status'], json_encode($day, \JSON_THROW_ON_ERROR));

        return self::listAt($day + ['questions' => []], 'questions');
    }

    private function tools(): DayWriteTools
    {
        return static::getContainer()->get(DayWriteTools::class);
    }
}
