<?php

namespace App\Tests\Mcp;

use App\Dev\Jira\Catalog;
use App\Tests\Support\DayApi;
use App\Tests\Support\JiraApi;
use App\Tests\Support\McpApi;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;

/**
 * Le serveur MCP tel que le client MCP le lance : « mcp:server daytrack », sur STDIO, dans un
 * processus à part et sur la base des tests, avec son horloge et son Jira simulé à lui. La
 * page écrit par l'API, à côté de lui, comme chez l'utilisateur, sur un jour qui reste passé
 * et d'une autre année quelle que soit l'heure du serveur.
 */
final class McpServerTest extends WebTestCase
{
    use DayApi {
        setUp as private openDay;
    }
    use JiraApi;
    use McpApi;

    private const string EXPORT = 'Export CSV des commandes filtrées par période et par statut';

    private const string DAY = '2020-01-06';

    /** Au-delà, des clients MCP coupent la fin d'un texte sans le dire. */
    private const int TEXT_MAX = 2048;

    protected function setUp(): void
    {
        $this->openDay();
        $this->connect();
    }

    protected function tearDown(): void
    {
        $this->client->disconnect();
        parent::tearDown();
    }

    public function testLeClientLitUneJourneeCommeLaPageLaMontre(): void
    {
        // Given : une matinée avec un trou, saisie par la page.
        $this->linkJira();
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482', 'Mapping'), self::pause('10:00', '10:15'), self::work('10:30', '11:00', 'SHOP-531')], self::DAY);

        // When
        $days = self::listAt($this->call('read_days', ['dates' => [self::DAY]]), 'days');

        // Then : le jour nommé comme l'écran, avec son année, qui n'est pas celle d'aujourd'hui.
        self::assertSame([[
            'date' => self::DAY,
            'day' => 'lundi 6 janvier 2020',
            'version' => 1,
            'working' => true,
            'declaredOff' => false,
            'objective' => 450,
            'blocks' => [
                ['start' => '09:00', 'end' => '10:00', 'kind' => 'work', 'ticket' => 'SHOP-482', 'title' => self::EXPORT, 'comment' => 'Mapping', 'recurrence' => null],
                ['start' => '10:00', 'end' => '10:15', 'kind' => 'pause', 'ticket' => null, 'title' => null, 'comment' => null, 'recurrence' => null],
                ['start' => '10:30', 'end' => '11:00', 'kind' => 'work', 'ticket' => 'SHOP-531', 'title' => 'Reproduire le blocage du bouton Payer', 'comment' => null, 'recurrence' => null],
            ],
            'gaps' => [['start' => '10:15', 'end' => '10:30']],
            'figures' => ['worked' => 90, 'remaining' => 360, 'balance' => -360, 'projectedEnd' => null],
            'send' => ['state' => 'unsent', 'sentAt' => null, 'attemptedAt' => null, 'failure' => null, 'note' => null, 'tickets' => []],
        ]], $days);
    }

    public function testUnJourHorsDuCalendrierSeRefuseSansEmpecherLesAutres(): void
    {
        // When
        $days = self::listAt($this->call('read_days', ['dates' => ['2026-02-30', self::DAY]]), 'days');

        // Then
        self::assertSame(['date' => '2026-02-30', 'refused' => 'Ce jour n\'existe pas au calendrier, ou tombe après la fin du mois prochain.'], $days[0]);
        self::assertSame('lundi 6 janvier 2020', self::at($days, 1, 'day'));
    }

    public function testUnChangementDeLaPageSeLitALaLectureSuivante(): void
    {
        // Given : le client a déjà lu la journée, puis la page la change.
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482')], self::DAY);
        $this->call('read_days', ['dates' => [self::DAY]]);
        $this->write(1, [self::work('09:00', '10:00', 'SHOP-519')], self::DAY);

        // When
        $blocks = self::listAt($this->call('read_days', ['dates' => [self::DAY]]), 'days', 0, 'blocks');

        // Then
        self::assertSame(['SHOP-519'], array_column($blocks, 'ticket'));
    }

    public function testLeClientLitLaDateDuJour(): void
    {
        // Given : l'horloge du serveur n'est pas figée.
        $timezone = $_SERVER['DAYTRACK_TIMEZONE'];
        self::assertIsString($timezone);
        $expected = new \DateTimeImmutable('now', new \DateTimeZone($timezone))->format('Y-m-d');

        // When
        $today = $this->call('get_today');

        // Then
        self::assertSame($expected, $today['date']);
    }

    public function testLeClientRetrouveDayTrackApresDeuxHeuresSansAppel(): void
    {
        // Given : une session ouverte, puis deux heures sans appel, le temps d'une réunion.
        $this->call('get_today');
        $sessions = glob(self::$kernel?->getCacheDir().'/mcp-sessions/daytrack/*');
        self::assertNotEmpty($sessions);
        foreach ($sessions as $session) {
            touch($session, time() - 2 * 3600);
        }

        // When
        $today = $this->call('get_today');

        // Then
        self::assertArrayHasKey('date', $today);
    }

    public function testLesFavorisSeLisentDansLeurOrdreAvecLeurTitre(): void
    {
        // Given
        $this->linkJira();
        $this->send('POST', '/api/favorites', ['ticket' => 'SHOP-519', 'position' => 0]);
        $this->send('POST', '/api/favorites', ['ticket' => 'SHOP-482', 'name' => 'Export', 'position' => 0]);

        // When
        $favorites = $this->call('list_favorites');

        // Then
        self::assertSame(['favorites' => [
            ['ticket' => 'SHOP-482', 'name' => 'Export', 'title' => self::EXPORT],
            ['ticket' => 'SHOP-519', 'name' => null, 'title' => 'Le total du panier ignore la remise quand le code est saisi en minuscules'],
        ]], $favorites);
    }

    public function testUnTicketSeVerifieDansJiraParSonIdentifiantReecritCommeUneSaisie(): void
    {
        // Given
        $this->linkJira();

        // When
        $ticket = $this->call('check_ticket', ['key' => ' shop-482 ']);

        // Then
        self::assertSame(['key' => 'SHOP-482', 'status' => 'found', 'title' => self::EXPORT, 'type' => 'Story'], $ticket);
    }

    public function testCeQuiNAPasLaFormeDUnTicketSeRefuseCommeALEcran(): void
    {
        // When
        $result = $this->client->callTool('check_ticket', ['key' => 'pas un ticket']);

        // Then
        self::assertTrue($result->isError);
        self::assertSame('Un identifiant de ticket s\'écrit comme SHOP-482.', self::text($result));
    }

    public function testUnClientQuiBoucleNeMarteLePasJira(): void
    {
        // Given : trente vérifications dans la minute.
        $this->linkJira();
        foreach (range(1, 30) as $ignored) {
            $this->call('check_ticket', ['key' => 'SHOP-482']);
        }

        // When
        $result = $this->client->callTool('check_ticket', ['key' => 'SHOP-482']);

        // Then
        self::assertTrue($result->isError);
        self::assertMatchesRegularExpression('/^Trop de demandes à Jira d\'un coup : réessayez dans [1-6]?[0-9] secondes?\.$/', self::text($result));
    }

    public function testLesConsignesEtLesOutilsSeLisentEnEntierChezTousLesClients(): void
    {
        // When
        $texts = ['consignes' => $this->client->getInstructions() ?? ''];
        foreach ($this->client->listTools()->tools as $tool) {
            $texts[$tool->name] = $tool->description ?? '';
        }

        // Then
        self::assertArrayHasKey('send_days', $texts);
        self::assertSame([], array_filter(array_map(mb_strlen(...), $texts), static fn (int $length): bool => 0 === $length || $length > self::TEXT_MAX));
    }

    public function testAucuneReponseNeLaisseSortirLeJetonJira(): void
    {
        // Given
        $this->linkJira();
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482')], self::DAY);
        $this->send('POST', '/api/favorites', ['ticket' => 'SHOP-482', 'position' => 0]);

        // When
        $answers = json_encode([
            $this->client->getInstructions(),
            $this->client->listTools(),
            $this->call('get_today'),
            $this->call('read_days', ['dates' => [self::DAY]]),
            $this->call('list_favorites'),
            $this->call('check_ticket', ['key' => 'SHOP-482']),
            $this->call('change_blocks', ['days' => [['date' => self::DAY, 'version' => 1, 'changes' => [self::work('10:00', '11:00', 'SHOP-9999')]]]]),
            $this->call('set_objectives', ['days' => [['date' => self::DAY, 'version' => 1, 'objective' => 0]]]),
            $this->call('set_recurrence', ['date' => self::DAY, 'version' => 1, 'start' => '09:00', 'recurrence' => ['weekdays' => [1]]]),
            $this->call('read_settings'),
            $this->call('change_settings', ['workingDays' => [['weekday' => 6, 'worked' => true]]]),
            // Un envoi refusé, sur la version d'avant, puis un envoi parti et relu.
            $this->call('send_days', ['days' => [['date' => self::DAY, 'version' => 1], ['date' => self::DAY, 'version' => 2, 'anyway' => true]]]),
        ], \JSON_THROW_ON_ERROR);

        // Then
        self::assertStringNotContainsString(Catalog::API_TOKEN, $answers);
    }
}
