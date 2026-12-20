<?php

namespace App\Tests\Mcp;

use App\Mcp\DayWriteTools;
use App\Tests\Support\DayApi;
use App\Tests\Support\JiraApi;
use App\Tests\Support\McpApi;
use App\Tests\Support\RecurrenceApi;
use Mcp\Exception\RequestException;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\Process\Process;

/**
 * Le client MCP change les journées par les gestes de la page, avec ses règles et ses
 * questions. La page et le serveur MCP partagent l'heure réelle : un bloc qui revient
 * n'interroge que d'aujourd'hui ou d'un jour à venir. Les jours passés sont de 2020.
 */
final class McpWriteTest extends WebTestCase
{
    use DayApi {
        setUp as private openDay;
    }
    use JiraApi;
    use McpApi;
    use RecurrenceApi;

    private const string MONDAY = '2020-01-06';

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

    public function testLeClientPoseUnTicketEtDitCeQuIlARecouvert(): void
    {
        // Given : une pause, que le client écrase sans question.
        $this->write(0, [self::pause('12:00', '12:15')], self::MONDAY);

        // When
        $answer = $this->change(self::MONDAY, [self::work('11:00', '12:15', ' shop-482 ', 'Mapping')]);

        // Then : ce que la page montre, et ce qu'il y avait avant.
        self::assertSame('done', $answer['status']);
        self::assertSame(['12:00-12:15 pause'], self::blocks(['blocks' => $answer['before']]));
        self::assertSame(['11:00-12:15 SHOP-482 « Mapping »'], self::blocks($this->day(self::MONDAY)));
    }

    public function testChaqueJourSeRefuseCommeALEcranSansEmpecherLesAutres(): void
    {
        // Given
        $this->linkJira();

        // When : un chevauchement, un ticket inconnu, un commentaire de deux lignes, une
        // journée changée depuis sa lecture, un jour hors du calendrier, et un geste juste.
        $days = self::listAt($this->call('change_blocks', ['days' => [
            ['date' => '2020-01-06', 'version' => 0, 'changes' => [self::work('09:00', '10:00', 'SHOP-482'), self::pause('09:45', '10:15')]],
            ['date' => '2020-01-07', 'version' => 0, 'changes' => [self::work('09:00', '10:00', 'SHOP-9999')]],
            ['date' => '2020-01-08', 'version' => 0, 'changes' => [self::work('09:00', '10:00', 'SHOP-482', "Mapping\nExport")]],
            ['date' => '2020-01-09', 'version' => 3, 'changes' => [self::work('09:00', '10:00', 'SHOP-482')]],
            ['date' => '2026-02-30', 'version' => 0, 'changes' => [self::work('09:00', '10:00', 'SHOP-482')]],
            ['date' => '2020-01-10', 'version' => 0, 'changes' => [self::work('09:00', '10:00', 'SHOP-482')]],
        ]]), 'days');

        // Then
        self::assertSame([
            ['changes[1]', 'Deux créneaux du geste couvrent le même quart d\'heure.'],
            ['changes[0].ticket', 'Ticket introuvable dans Jira. Vérifiez l\'identifiant.'],
            ['changes[0].comment', 'Le commentaire tient sur une ligne.'],
            ['version', 'La journée a changé depuis sa lecture : relisez-la d\'abord.'],
            ['date', 'Ce jour n\'existe pas au calendrier, ou tombe après la fin du mois prochain.'],
        ], array_map(static fn (int $index): array => [self::at($days, $index, 'refusals', 0, 'field'), self::at($days, $index, 'refusals', 0, 'message')], range(0, 4)));
        self::assertSame('done', self::at($days, 5, 'status'));
        self::assertSame([], self::blocks($this->day('2020-01-08')));
    }

    public function testUnTicketRecouvertAttendLaReponseDeLUtilisateur(): void
    {
        // Given
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482', 'Mapping')], self::MONDAY);

        // When
        $question = $this->change(self::MONDAY, [self::work('09:30', '10:30', 'SHOP-519')]);
        $answer = $this->change(self::MONDAY, [self::work('09:30', '10:30', 'SHOP-519')], ['replace' => true]);

        // Then : rien d'écrit avant la réponse, puis ce que la question annonçait.
        self::assertSame([['replace', ['09:30-10:00 SHOP-482 « Mapping »']]], self::questions($question));
        self::assertSame(['09:30-10:00 SHOP-482 « Mapping »'], self::blocks(['blocks' => $answer['before']]));
        self::assertSame(['09:00-09:30 SHOP-482 « Mapping »', '09:30-10:30 SHOP-519'], self::blocks($this->day(self::MONDAY)));
    }

    public function testUnBlocQuiRevientChangeCetteFoisOuLesSuivantesSelonLaReponse(): void
    {
        // Given : un daily chaque lundi.
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());

        // When : son commentaire change un lundi, cette fois seulement, puis le lundi d'après
        // avec les suivantes.
        $question = $this->change(self::monday(), [self::work('09:00', '09:15', 'OPS-12', 'Daily long')]);
        $unanswered = $this->shown(self::monday());
        $this->change(self::monday(), [self::work('09:00', '09:15', 'OPS-12', 'Daily long')], ['scope' => 'once']);
        $this->change(self::monday(1), [self::work('09:00', '09:15', 'OPS-12', 'Point')], ['scope' => 'following']);

        // Then
        self::assertSame([['scope', ['09:00-09:15 OPS-12 « Daily » ↻']]], self::questions($question));
        self::assertSame(['09:00-09:15 OPS-12 « Daily » ↻'], $unanswered);
        self::assertSame(
            [['09:00-09:15 OPS-12 « Daily long »'], ['09:00-09:15 OPS-12 « Point » ↻'], ['09:00-09:15 OPS-12 « Point » ↻']],
            array_map(fn (int $week): array => $this->shown(self::monday($week)), [0, 1, 2]),
        );
    }

    public function testEffacerUnBlocQuiRevientAvecLesSuivantesArreteSaRecurrence(): void
    {
        // Given
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());

        // When
        $question = $this->change(self::monday(1), [self::clear('09:00', '09:15')]);
        $this->change(self::monday(1), [self::clear('09:00', '09:15')], ['scope' => 'following']);

        // Then
        self::assertSame([['scope', ['09:00-09:15 OPS-12 « Daily » ↻']]], self::questions($question));
        self::assertSame([['09:00-09:15 OPS-12 « Daily » ↻'], [], []], array_map(fn (int $week): array => $this->shown(self::monday($week)), [0, 1, 2]));
    }

    public function testEffacerUneFoisPoseeEnDeuxMorceauxAvecLesSuivantesArreteSaRecurrence(): void
    {
        // Given : un ticket saisi d'avance au milieu du créneau d'un daily, qui se pose autour.
        $this->write(0, [self::work('09:15', '09:30', 'SHOP-482')], self::monday(1));
        $this->repeat(0, self::work('09:00', '09:45', 'OPS-12', 'Daily'), [1], date: self::monday());

        // When
        $question = $this->change(self::monday(1), [self::clear('09:00', '09:15'), self::clear('09:30', '09:45')]);
        $this->change(self::monday(1), [self::clear('09:00', '09:15'), self::clear('09:30', '09:45')], ['scope' => 'following']);

        // Then
        self::assertSame([['scope', ['09:00-09:15 OPS-12 « Daily » ↻', '09:30-09:45 OPS-12 « Daily » ↻']]], self::questions($question));
        self::assertSame([['09:15-09:30 SHOP-482'], []], [$this->shown(self::monday(1)), $this->shown(self::monday(2))]);
    }

    /**
     * @param array<string, ?string>                          $change
     * @param array{list<string>, list<string>, list<string>} $weeks  ce que montrent les trois lundis, une fois répondu
     */
    #[DataProvider('pieces')]
    public function testUnSeulMorceauDUneFoisEnDeuxMorceauxChangeLaFoisEntiereSelonLaReponse(array $change, array $weeks): void
    {
        // Given : un daily chaque lundi, et deux lundis où un ticket saisi d'avance le coupe en deux.
        $this->write(0, [self::work('09:15', '09:30', 'SHOP-482')], self::monday());
        $this->write(0, [self::work('09:15', '09:30', 'SHOP-482')], self::monday(1));
        $this->repeat(0, self::work('09:00', '09:45', 'OPS-12', 'Daily'), [1], date: self::monday(-1));

        // When : cette fois seulement le premier lundi, avec les suivantes le deuxième.
        $question = $this->change(self::monday(), [$change]);
        $unanswered = $this->shown(self::monday());
        $this->change(self::monday(), [$change], ['scope' => 'once']);
        $this->change(self::monday(1), [$change], ['scope' => 'following']);

        // Then
        self::assertSame([['scope', ['09:00-09:15 OPS-12 « Daily » ↻', '09:30-09:45 OPS-12 « Daily » ↻']]], self::questions($question));
        self::assertSame(['09:00-09:15 OPS-12 « Daily » ↻', '09:15-09:30 SHOP-482', '09:30-09:45 OPS-12 « Daily » ↻'], $unanswered);
        self::assertSame($weeks, array_map(fn (int $week): array => $this->shown(self::monday($week)), [0, 1, 2]));
    }

    /**
     * @return iterable<string, array{array<string, ?string>, array{list<string>, list<string>, list<string>}}>
     */
    public static function pieces(): iterable
    {
        yield 'le premier change de commentaire' => [self::work('09:00', '09:15', 'OPS-12', 'Daily long'), [
            ['09:00-09:15 OPS-12 « Daily long »', '09:15-09:30 SHOP-482', '09:30-09:45 OPS-12 « Daily long »'],
            ['09:00-09:15 OPS-12 « Daily long » ↻', '09:15-09:30 SHOP-482', '09:30-09:45 OPS-12 « Daily long » ↻'],
            ['09:00-09:45 OPS-12 « Daily long » ↻'],
        ]];
        yield 'le second s\'efface' => [self::clear('09:30', '09:45'), [['09:15-09:30 SHOP-482'], ['09:15-09:30 SHOP-482'], []]];
    }

    public function testEffacerLeBasDUnBlocQuiRevientAvecLesSuivantesLeRaccourcit(): void
    {
        // Given
        $this->repeat(0, self::work('09:00', '09:30', 'OPS-12', 'Daily'), [1], date: self::monday());

        // When
        $question = $this->change(self::monday(), [self::clear('09:15', '09:30')]);
        $this->change(self::monday(), [self::clear('09:15', '09:30')], ['scope' => 'following']);

        // Then
        self::assertSame([['scope', ['09:00-09:30 OPS-12 « Daily » ↻']]], self::questions($question));
        self::assertSame(['09:00-09:15 OPS-12 « Daily » ↻'], $this->shown(self::monday(1)));
    }

    public function testUnBlocQuiRevientChangeAvecLesSuivantesParUnGesteASeulement(): void
    {
        // Given
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());
        $gesture = [self::clear('09:00', '09:15'), self::work('14:00', '15:00', 'SHOP-482')];

        // When : effacé avec un ticket posé ailleurs, d'un même geste.
        $question = $this->change(self::monday(), $gesture);
        $following = $this->change(self::monday(), $gesture, ['scope' => 'following']);

        // Then : la question vient quand même, et les suivantes attendent un geste à elles.
        self::assertSame([['scope', ['09:00-09:15 OPS-12 « Daily » ↻']]], self::questions($question));
        self::assertSame('Avec les suivantes, un geste ne change qu\'une récurrence, et rien d\'autre ce jour-là : faites le reste à part.', self::at($following, 'refusals', 0, 'message'));
        self::assertSame(['09:00-09:15 OPS-12 « Daily » ↻'], $this->shown(self::monday()));
    }

    public function testUnBlocQuiRevientReecritTelQuelResteASaRecurrence(): void
    {
        // Given
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());

        // When : toute la journée réécrite, le daily tel qu'il est.
        $answer = $this->change(self::monday(), [self::work('09:00', '09:15', 'OPS-12', 'Daily'), self::work('10:00', '11:00', 'SHOP-482')]);

        // Then
        self::assertSame('done', $answer['status']);
        self::assertSame(['09:00-09:15 OPS-12 « Daily » ↻', '10:00-11:00 SHOP-482'], $this->shown(self::monday()));
    }

    public function testLeMemeContenuPoseAColeDUnBlocQuiRevientLAllonge(): void
    {
        // Given
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());

        // When
        $question = $this->change(self::monday(), [self::work('09:15', '09:30', 'OPS-12', 'Daily')]);
        $this->change(self::monday(), [self::work('09:15', '09:30', 'OPS-12', 'Daily')], ['scope' => 'following']);

        // Then
        self::assertSame([['scope', ['09:00-09:15 OPS-12 « Daily » ↻']]], self::questions($question));
        self::assertSame(['09:00-09:30 OPS-12 « Daily » ↻'], $this->shown(self::monday(1)));
    }

    public function testUnJourNonTravailleNeSOuvreQueSurDemande(): void
    {
        // When : un samedi vide, fermé à l'écran.
        $question = $this->change('2020-01-11', [self::work('09:00', '10:00', 'SHOP-482')]);
        $answer = $this->change('2020-01-11', [self::work('09:00', '10:00', 'SHOP-482')], ['open' => true]);

        // Then
        self::assertSame([['question' => 'closed', 'reason' => 'Samedi n\'est pas un jour travaillé.']], self::listAt($question, 'questions'));
        self::assertSame(['done', ['09:00-10:00 SHOP-482']], [$answer['status'], $this->shown('2020-01-11')]);
    }

    public function testDesCongesSePosentSurPlusieursJoursSaufUnJourNonTravaille(): void
    {
        // When : le lundi et le mardi à 0h00, et le samedi, que les réglages ne travaillent pas.
        $days = self::listAt($this->call('set_objectives', ['days' => array_map(
            static fn (string $date): array => ['date' => $date, 'version' => 0, 'objective' => 0],
            ['2020-01-06', '2020-01-07', '2020-01-11'],
        )]), 'days');

        // Then
        self::assertSame([['done', 450, true], ['done', 450, true]], array_map(static fn (int $index): array => [self::at($days, $index, 'status'), self::at($days, $index, 'previousObjective'), self::at($days, $index, 'day', 'declaredOff')], [0, 1]));
        self::assertSame('Ce jour n\'est pas travaillé : il n\'a pas d\'objectif.', self::at($days, 2, 'refusals', 0, 'message'));
    }

    public function testUnCongeAnnonceLesBlocsQuIlRetireAvantDeLesRetirer(): void
    {
        // Given : le daily prévu d'un lundi à venir.
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());

        // When
        $question = $this->objective(self::monday(1), 0);
        $unanswered = $this->shown(self::monday(1));
        $this->objective(self::monday(1), 0, ['withdraw' => true]);
        $withdrawn = $this->shown(self::monday(1));
        $this->objective(self::monday(1), 450);

        // Then : retiré par le 0h00, rendu par le retour à l'objectif.
        self::assertSame([['withdrawal', ['09:00-09:15 OPS-12 « Daily » ↻']]], self::questions($question));
        self::assertSame([['09:00-09:15 OPS-12 « Daily » ↻'], [], ['09:00-09:15 OPS-12 « Daily » ↻']], [$unanswered, $withdrawn, $this->shown(self::monday(1))]);
    }

    public function testZeroSurUnJourDontCEstLObjectifHabituelNeRetireRien(): void
    {
        // Given : les lundis sans objectif, et leur daily.
        $this->putHabitualObjective(1, 0);
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());

        // When
        $answer = $this->objective(self::monday(1), 0);

        // Then : ce n'est pas un congé, le daily reste.
        self::assertSame(['done', false], [$answer['status'], self::at($answer, 'day', 'declaredOff')]);
        self::assertSame(['09:00-09:15 OPS-12 « Daily » ↻'], $this->shown(self::monday(1)));
    }

    public function testUnObjectifEcritZeroVirguleZeroDemandeAussiAvantDeRetirer(): void
    {
        // Given : un client qui écrit 0.0, que le SDK rend en nombre à virgule ; celui des tests
        // écrit 0, d'où l'appel direct.
        $this->repeat(0, self::work('09:00', '09:15', 'OPS-12', 'Daily'), [1], date: self::monday());

        // When
        $days = $this->tools()->setObjectives([['date' => self::monday(1), 'version' => (float) $this->version(self::monday(1)), 'objective' => 0.0]]);

        // Then
        self::assertSame('question', self::at($days, 'days', 0, 'status'));
    }

    public function testUneVersionQuiNeTientPasDansUnEntierSeRefuseSansEmpecherLesAutresJours(): void
    {
        // When
        $change = ['start' => '09:00', 'end' => '10:00', 'kind' => 'work', 'ticket' => 'SHOP-482'];
        $days = $this->tools()->changeBlocks([
            ['date' => self::MONDAY, 'version' => 1e20, 'changes' => [$change]],
            ['date' => '2020-01-07', 'version' => 0, 'changes' => [$change]],
        ]);

        // Then
        self::assertSame(['refused', 'done'], array_column($days['days'], 'status'));
    }

    public function testUnOngletResteOuvertNEcrasePasLeGesteDuClient(): void
    {
        // Given : la page a lu la journée, puis le client y écrit.
        $version = self::at($this->day(self::MONDAY), 'version');
        self::assertIsInt($version);
        $this->change(self::MONDAY, [self::work('09:00', '10:00', 'SHOP-482')]);

        // When
        [$status] = $this->patchSlots($version, [self::work('09:00', '10:00', 'SHOP-519')], self::MONDAY);

        // Then
        self::assertSame(409, $status);
        self::assertSame(['09:00-10:00 SHOP-482'], self::blocks($this->day(self::MONDAY)));
    }

    public function testUnChampInconnuSeRefuseSansRienEcrire(): void
    {
        // When
        try {
            $this->client->callTool('change_blocks', ['days' => [['date' => self::MONDAY, 'version' => 0, 'changes' => [self::work('09:00', '10:00', 'SHOP-482') + ['commentaire' => 'Mapping']]]]]);
            self::fail('Un champ inconnu est passé.');
        } catch (RequestException $exception) {
            // Then
            self::assertStringContainsString('commentaire', $exception->getMessage());
        }
        self::assertSame([], self::blocks($this->day(self::MONDAY)));
    }

    public function testUneReponseMalPlaceeSeRefuseAuLieuDEtreIgnoree(): void
    {
        // Then
        $this->expectException(RequestException::class);

        // When : « scope » hors du jour auquel il répond.
        $this->client->callTool('change_blocks', ['days' => [['date' => self::MONDAY, 'version' => 0, 'changes' => [self::work('09:00', '10:00', 'SHOP-482')]]], 'scope' => 'once']);
    }

    public function testLeClientAttendQueLaPageAitFiniDEcrire(): void
    {
        // Given : une autre écriture tient la base pendant une seconde, dans son processus.
        $path = static::getContainer()->get('doctrine.dbal.default_connection')->getParams()['path'] ?? null;
        self::assertIsString($path);
        $other = new Process(['php', '-r', '$base = new PDO("sqlite:".$argv[1]); $base->exec("BEGIN IMMEDIATE"); echo "verrou\n"; usleep(1000000); $base->exec("COMMIT");', $path]);
        $other->start();
        $other->waitUntil(static fn (string $type, string $output): bool => str_contains($output, 'verrou'));
        $start = microtime(true);

        // When
        $answer = $this->change(self::MONDAY, [self::work('09:00', '10:00', 'SHOP-482')]);

        // Then
        self::assertSame('done', $answer['status']);
        self::assertGreaterThan(0.5, microtime(true) - $start);
        $other->wait();
    }

    public function testUnClientQuiBoucleNeMarteLePasJiraMemeAvecUnTicketIntrouvable(): void
    {
        // Given : un ticket déjà demandé dans la minute.
        $this->linkJira();
        $this->jiraLimiter()->create()->consume();

        // When : un ticket introuvable sur trente jours, que Jira se voit redemander chaque jour,
        // puis une pause, qui ne lui demande rien.
        $days = self::listAt($this->call('change_blocks', ['days' => [
            ...array_map(static fn (int $day): array => ['date' => \sprintf('2020-01-%02d', $day), 'version' => 0, 'changes' => [self::work('09:00', '10:00', 'SHOP-9999')]], range(1, 30)),
            ['date' => '2020-01-31', 'version' => 0, 'changes' => [self::pause('12:00', '13:00')]],
        ]]), 'days');

        // Then
        self::assertSame('Ticket introuvable dans Jira. Vérifiez l\'identifiant.', self::at($days, 28, 'refusals', 0, 'message'));
        self::assertStringStartsWith('Trop de demandes à Jira d\'un coup', self::stringAt($days, 29, 'refusals', 0, 'message'));
        self::assertSame('done', self::at($days, 30, 'status'));
    }

    /**
     * Un geste du client sur un jour, sur la version qu'il en a lue, et la réponse de ce jour.
     *
     * @param list<array<string, ?string>> $changes
     * @param array<string, mixed>         $answers
     *
     * @return array<mixed>
     */
    private function change(string $date, array $changes, array $answers = []): array
    {
        return self::first($this->call('change_blocks', ['days' => [['date' => $date, 'version' => $this->version($date), 'changes' => $changes] + $answers]]));
    }

    /**
     * @param array<string, mixed> $answers
     *
     * @return array<mixed>
     */
    private function objective(string $date, int $objective, array $answers = []): array
    {
        return self::first($this->call('set_objectives', ['days' => [['date' => $date, 'version' => $this->version($date), 'objective' => $objective] + $answers]]));
    }

    /**
     * La réponse du seul jour demandé.
     *
     * @param array<mixed> $answer
     *
     * @return array<mixed>
     */
    private static function first(array $answer): array
    {
        $day = self::at($answer, 'days', 0);
        self::assertIsArray($day);

        return $day;
    }

    private function tools(): DayWriteTools
    {
        return static::getContainer()->get(DayWriteTools::class);
    }

    /**
     * Chaque question d'une réponse, et les blocs qu'elle nomme.
     *
     * @param array<mixed> $answer
     *
     * @return list<array{mixed, list<string>}>
     */
    private static function questions(array $answer): array
    {
        self::assertSame('question', $answer['status'] ?? null);

        return array_map(static fn (mixed $question): array => [self::at($question, 'question'), self::arrowed(self::listAt($question, 'blocks'))], self::listAt($answer, 'questions'));
    }
}
