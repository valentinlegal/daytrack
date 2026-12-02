<?php

namespace App\Tests\Day;

use App\Day\UserCalendar;
use App\Tests\Support\ReadsJson;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Clock\MockClock;

/**
 * Le jour de l'utilisateur, jamais celui de l'heure universelle.
 */
final class UserCalendarTest extends TestCase
{
    use ReadsJson;

    public function testA0030AParisOnEstLeLendemainDeLHeureUniverselle(): void
    {
        $calendar = self::calendarAt('2026-10-06 22:30:00 UTC');

        self::assertSame('2026-10-07', $calendar->today()->format('Y-m-d'));
        self::assertSame(30, $calendar->minuteOf(self::date('2026-10-07')));
        self::assertNull($calendar->minuteOf(self::date('2026-10-06')));
    }

    public function testLeJourDuPassageALHeureDHiverGardeSesHeuresDeGrille(): void
    {
        // Le 25 octobre 2026, à 03:00 à Paris, il redevient 02:00.
        $calendar = self::calendarAt('2026-10-25 14:20:00 UTC');

        self::assertSame('2026-10-25', $calendar->today()->format('Y-m-d'));
        self::assertSame(15 * 60 + 20, $calendar->minuteOf(self::date('2026-10-25')));
    }

    #[DataProvider('lastOpenDays')]
    public function testUnJourSOuvreJusquAuDernierJourDuMoisSuivantCommeDansLeNavigateur(string $today, string $last): void
    {
        $calendar = self::calendarAt($today.' 10:00:00 Europe/Paris');

        self::assertSame($last, $calendar->open($last)?->format('Y-m-d'));
        self::assertNull($calendar->open(self::date($last)->modify('+1 day')->format('Y-m-d')));
    }

    public function testLePasseSOuvreToujoursEtUnJourQuiNExistePasJamais(): void
    {
        $calendar = self::calendarAt('2026-10-06 10:00:00 Europe/Paris');

        self::assertSame('2019-01-01', $calendar->open('2019-01-01')?->format('Y-m-d'));
        self::assertNull($calendar->open('2026-02-30'));
    }

    public function testLaLimiteSuitMinuitDeLUtilisateur(): void
    {
        // 23:30 en heure universelle, le 31 octobre : il est déjà le 1er novembre à Paris.
        $calendar = self::calendarAt('2026-10-31 23:30:00 UTC');

        self::assertSame('2026-12-31', $calendar->open('2026-12-31')?->format('Y-m-d'));
    }

    public function testUneDateQuiNExistePasAuCalendrierEstRefusee(): void
    {
        foreach (['2026-02-29', '2026-02-30', '2026-13-01', '2026-10-6', '06-10-2026', '2026-10-06 ', ''] as $value) {
            self::assertNull(UserCalendar::date($value), $value);
        }
        self::assertSame('2028-02-29', UserCalendar::date('2028-02-29')?->format('Y-m-d'));
    }

    /**
     * @return iterable<string, array{string, string}>
     */
    public static function lastOpenDays(): iterable
    {
        $json = file_get_contents(__DIR__.'/../cases/last-open-day.json');
        self::assertIsString($json);

        foreach (self::listAt(json_decode($json, true, flags: \JSON_THROW_ON_ERROR), 'cases') as $case) {
            yield self::stringAt($case, 'name') => [self::stringAt($case, 'today'), self::stringAt($case, 'last')];
        }
    }

    private static function calendarAt(string $now): UserCalendar
    {
        return new UserCalendar(new MockClock($now), 'Europe/Paris');
    }

    private static function date(string $value): \DateTimeImmutable
    {
        return UserCalendar::date($value) ?? throw new \LogicException($value);
    }
}
