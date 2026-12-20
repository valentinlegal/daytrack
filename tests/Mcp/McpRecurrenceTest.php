<?php

namespace App\Tests\Mcp;

use App\Tests\Support\DayApi;
use App\Tests\Support\McpApi;
use App\Tests\Support\RecurrenceApi;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;

/**
 * Le client MCP fait revenir un bloc, ou change la règle d'une récurrence, comme la case
 * « Récurrence » de la fenêtre d'un bloc, avec ses refus. La page et le serveur MCP partagent
 * l'heure réelle : les jours sont des lundis à venir.
 */
final class McpRecurrenceTest extends WebTestCase
{
    use DayApi {
        setUp as private openDay;
    }
    use McpApi;
    use RecurrenceApi;

    protected function setUp(): void
    {
        $this->openDay();
        // L'heure du processus, pas celle que DayApi fige.
        self::mockTime(new \DateTimeImmutable());
        $this->connect();
    }

    protected function tearDown(): void
    {
        $this->client->disconnect();
        parent::tearDown();
    }

    public function testLeClientFaitRevenirUnBlocPoseEtDitOuIlLePosera(): void
    {
        // Given : le point d'équipe, posé un lundi.
        $this->write(0, [self::work('10:00', '10:30', 'OPS-12', 'Point')], self::monday());

        // When : chaque lundi.
        $answer = $this->setRecurrence(self::monday(), '10:00', ['kind' => 'weekly', 'weekdays' => [1]]);

        // Then : les lundis suivants jusqu'à la fin du mois prochain, cinq au plus, comme read_days les montre.
        $mondays = array_values(array_filter(array_map(self::monday(...), range(1, 5)), $this->opens(...)));
        self::assertSame('done', $answer['status']);
        self::assertSame(['weekly', [1], 1, null], [self::at($answer, 'recurrence', 'kind'), self::at($answer, 'recurrence', 'weekdays'), self::at($answer, 'recurrence', 'everyWeeks'), self::at($answer, 'recurrence', 'until')]);
        self::assertSame($mondays, self::at($answer, 'next'));
        self::assertSame(['10:00-10:30 OPS-12 « Point » ↻'], $this->shown(self::monday(1)));
    }

    public function testLeClientChangeLaRegleAPartirDeCetteFoisSansToucherAuxPrecedentes(): void
    {
        // Given : un daily chaque lundi, depuis ce lundi.
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());
        $seen = self::at($this->call('read_days', ['dates' => [self::monday(1)]]), 'days', 0, 'blocks', 0, 'recurrence');

        // When : un lundi sur deux, à partir du lundi d'après.
        $answer = $this->setRecurrence(self::monday(1), '09:00', ['kind' => 'weekly', 'weekdays' => [1], 'everyWeeks' => 2], $seen);

        // Then
        self::assertSame('done', $answer['status']);
        self::assertSame(2, self::at($answer, 'recurrence', 'everyWeeks'));
        self::assertSame(
            [['09:00-09:15 OPS-12 « Daily » ↻'], ['09:00-09:15 OPS-12 « Daily » ↻'], [], ['09:00-09:15 OPS-12 « Daily » ↻']],
            array_map(fn (int $week): array => $this->shown(self::monday($week)), [0, 1, 2, 3]),
        );
    }

    public function testLaMemeRegleNEcritRien(): void
    {
        // Given
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());
        $seen = self::at($this->call('read_days', ['dates' => [self::monday(1)]]), 'days', 0, 'blocks', 0, 'recurrence');
        $version = $this->version(self::monday(1));

        // When
        $answer = $this->setRecurrence(self::monday(1), '09:00', ['weekdays' => [1]], $seen);

        // Then
        self::assertSame(['done', $version], [$answer['status'], self::at($answer, 'day', 'version')]);
    }

    public function testUnBlocColleAUnBlocQuiRevientDemandeSIlLAllonge(): void
    {
        // Given : un daily chaque lundi de 09:00 à 09:15, et le même de 09:15 à 09:30 le lundi d'après.
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());
        $this->write($this->version(self::monday(1)), [self::work('09:15', '09:30', 'OPS-12', 'Daily')], self::monday(1));

        // When : chaque lundi, comme lui ; puis en l'allongeant.
        $question = $this->setRecurrence(self::monday(1), '09:15', ['weekdays' => [1]]);
        $answer = $this->setRecurrence(self::monday(1), '09:15', ['weekdays' => [1]], extend: true);

        // Then : la récurrence s'allonge à partir de ce lundi, et une seule revient.
        self::assertSame(['extend', ['09:00-09:15 OPS-12 « Daily » ↻']], [self::at($question, 'questions', 0, 'question'), self::arrowed(self::listAt($question, 'questions', 0, 'blocks'))]);
        self::assertSame('done', $answer['status']);
        self::assertSame(
            [['09:00-09:15 OPS-12 « Daily » ↻'], ['09:00-09:30 OPS-12 « Daily » ↻'], ['09:00-09:30 OPS-12 « Daily » ↻']],
            array_map(fn (int $week): array => $this->shown(self::monday($week)), [0, 1, 2]),
        );
    }

    public function testSansLAllongerLesDeuxBlocsSeFondentCeJourLaSeulement(): void
    {
        // Given : le même daily, et le même bloc collé le lundi d'après.
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());
        $this->write($this->version(self::monday(1)), [self::work('09:15', '09:30', 'OPS-12', 'Daily')], self::monday(1));

        // When
        $answer = $this->setRecurrence(self::monday(1), '09:15', ['weekdays' => [1]], extend: false);

        // Then : un seul bloc ce lundi, hors de la récurrence, qui revient telle quelle ensuite.
        self::assertSame(['done', false], [$answer['status'], \array_key_exists('recurrence', $answer)]);
        self::assertSame(
            [['09:00-09:30 OPS-12 « Daily »'], ['09:00-09:15 OPS-12 « Daily » ↻']],
            array_map(fn (int $week): array => $this->shown(self::monday($week)), [1, 2]),
        );
    }

    public function testChaqueRefusSeDitSansRienEcrire(): void
    {
        // Given : un daily chaque lundi, et un autre bloc le lundi d'après, au même créneau.
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());
        $this->write($this->version(self::monday(1)), [self::work('09:00', '09:15', 'SHOP-482'), self::work('11:00', '12:00', 'SHOP-519')], self::monday(1));
        $seen = self::at($this->call('read_days', ['dates' => [self::monday()]]), 'days', 0, 'blocks', 0, 'recurrence');

        // When : aucun bloc à 10:00 ; un bloc qui revient, sans sa récurrence ; une règle sans
        // jour ; le samedi, qui n'est pas travaillé ; le 1er mardi du mois, pour un bloc d'un
        // lundi ; le créneau du daily ; et la récurrence lue, changée depuis par la page.
        $refusals = [
            $this->setRecurrence(self::monday(1), '10:00', ['weekdays' => [1]]),
            $this->setRecurrence(self::monday(), '09:00', ['weekdays' => [1, 2]]),
            $this->setRecurrence(self::monday(1), '11:00', ['weekdays' => []]),
            $this->setRecurrence(self::monday(1), '11:00', ['weekdays' => [1, 6]]),
            $this->setRecurrence(self::monday(1), '11:00', ['kind' => 'monthly_weekday', 'weekdays' => [2], 'monthWeek' => 1]),
            $this->setRecurrence(self::monday(1), '09:00', ['weekdays' => [1]]),
        ];
        $this->saveRecurrence($this->version(self::monday()), [self::work('09:00', '09:15', 'OPS-12', 'Daily')], self::weekly([1], self::monday(4)), self::stringAt($seen, 'id'), self::monday());
        $refusals[] = $this->setRecurrence(self::monday(), '09:00', ['weekdays' => [1, 2]], $seen);

        // Then
        self::assertSame([
            ['start', 'Aucun bloc ne commence à 10:00 ce jour-là.'],
            ['replaces', 'Ce bloc revient déjà : donnez sa récurrence, telle que read_days l\'a rendue.'],
            ['recurrence.weekdays', 'Choisissez au moins un jour.'],
            ['recurrence.weekdays', 'Le samedi n\'est pas un jour travaillé.'],
            ['recurrence.rhythm', 'Ce rythme ne tombe pas le jour du bloc.'],
            ['recurrence.rhythm', "Ce créneau est déjà pris par la récurrence «\u{a0}Daily\u{a0}»."],
            [null, 'La journée a changé depuis sa lecture : relisez-la d\'abord.'],
        ], array_map(static fn (array $answer): array => [self::at($answer, 'refusals', 0, 'field'), self::at($answer, 'refusals', 0, 'message')], $refusals));
        self::assertSame(['09:00-09:15 SHOP-482', '11:00-12:00 SHOP-519'], $this->shown(self::monday(1)));
    }

    /**
     * La case « Récurrence » du bloc qui commence à $start, sur la version du jour que le client a lue.
     *
     * @param array<string, mixed> $recurrence
     * @param mixed                $replaces   la récurrence du bloc, telle que read_days l'a rendue
     *
     * @return array<mixed>
     */
    private function setRecurrence(string $date, string $start, array $recurrence, mixed $replaces = null, ?bool $extend = null): array
    {
        return $this->call('set_recurrence', array_filter(['date' => $date, 'version' => $this->version($date), 'start' => $start, 'recurrence' => $recurrence, 'replaces' => $replaces, 'extend' => $extend], static fn (mixed $argument): bool => null !== $argument));
    }

    /** Le calendrier ouvre ce jour : il ne tombe pas après la fin du mois prochain. */
    private function opens(string $date): bool
    {
        return !\array_key_exists('refused', (array) self::at($this->call('read_days', ['dates' => [$date]]), 'days', 0));
    }
}
