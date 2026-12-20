<?php

namespace App\Tests\Mcp;

use App\Tests\Support\DayApi;
use App\Tests\Support\JiraApi;
use App\Tests\Support\McpApi;
use Mcp\Exception\RequestException;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;

/**
 * Le client MCP lit et change les réglages de la page, chacun pour lui, avec ses refus. La page
 * et le serveur MCP partagent l'heure réelle : les journées sont des lundis à venir.
 */
final class McpSettingsTest extends WebTestCase
{
    use DayApi {
        setUp as private openDay;
    }
    use JiraApi;
    use McpApi;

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

    public function testLeClientLitLesReglagesDeLaPage(): void
    {
        // Given : un ticket dont Jira donne le type.
        $this->linkJira();
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482')], '2020-01-06');

        // When
        $settings = $this->call('read_settings');

        // Then
        self::assertSame([[450, 450, 450, 450, 450, 450, 450], [1, 2, 3, 4, 5], 'Story vert'], [$settings['objectives'], $settings['workingDays'], self::stringAt($settings, 'issueTypes', 0, 'name').' '.self::stringAt($settings, 'issueTypes', 0, 'color')]);
        self::assertContains('cyan', (array) self::at($settings, 'colors'));
    }

    public function testLObjectifDuLundiDitLesJourneesQuiLOntSuiviEtCellesQuiGardentLeLeur(): void
    {
        // Given : un lundi commencé, le suivant à 5h00 pour lui, le troisième encore vide.
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482')], self::monday());
        $this->putObjective($this->version(self::monday(1)), 300, self::monday(1));

        // When
        $answer = $this->call('change_settings', ['objectives' => [['weekday' => 1, 'objective' => 360]]]);

        // Then
        self::assertSame([['weekday' => 1, 'objective' => 360, 'status' => 'done', 'followed' => [self::monday()], 'kept' => [self::monday(1)]]], $answer['objectives']);
        self::assertSame(360, self::at($answer, 'settings', 'objectives', 0));
        self::assertSame([360, 300, 360], array_map(fn (int $week): mixed => self::at($this->call('read_days', ['dates' => [self::monday($week)]]), 'days', 0, 'objective'), [0, 1, 2]));
    }

    public function testChaqueChangementRepondPourLuiEtUnRefusNEcritRien(): void
    {
        // Given
        $this->linkJira();
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482')], '2020-01-06');
        $story = self::stringAt($this->call('read_settings'), 'issueTypes', 0, 'id');

        // When : un objectif hors du quart d'heure, le samedi travaillé, une teinte qui n'existe
        // pas, un type inconnu, et la Story en cyan.
        $answer = $this->call('change_settings', [
            'objectives' => [['weekday' => 2, 'objective' => 365]],
            'workingDays' => [['weekday' => 6, 'worked' => true]],
            'typeColors' => [['type' => $story, 'color' => 'pourpre'], ['type' => 'SHOP', 'color' => 'cyan'], ['type' => $story, 'color' => 'cyan']],
        ]);

        // Then : chacun répond pour lui, et « before » dit ce qu'il faut remettre.
        self::assertSame([['weekday' => 2, 'objective' => 365, 'status' => 'refused', 'refusals' => [['field' => 'objective', 'message' => 'L\'objectif se règle au quart d\'heure.']]]], $answer['objectives']);
        self::assertSame([['weekday' => 6, 'worked' => true, 'status' => 'done']], $answer['workingDays']);
        self::assertSame([
            ['type' => $story, 'color' => 'pourpre', 'status' => 'refused', 'refusals' => [['field' => 'color', 'message' => 'Cette teinte n\'existe pas : choisissez-en une des réglages.']]],
            ['type' => 'SHOP', 'color' => 'cyan', 'status' => 'refused', 'refusals' => [['field' => 'type', 'message' => 'Ce type n\'existe pas : relisez les réglages.']]],
            ['type' => $story, 'color' => 'cyan', 'status' => 'done'],
        ], $answer['typeColors']);
        self::assertSame(
            [[1, 2, 3, 4, 5], 'vert', [450, 450, 450, 450, 450, 450, 450], [1, 2, 3, 4, 5, 6], 'cyan'],
            [self::at($answer, 'before', 'workingDays'), self::at($answer, 'before', 'issueTypes', 0, 'color'), self::at($answer, 'settings', 'objectives'), self::at($answer, 'settings', 'workingDays'), self::at($answer, 'settings', 'issueTypes', 0, 'color')],
        );
    }

    public function testUnJourHorsDeLaSemaineSeRefuseAvantToutChangement(): void
    {
        // Then
        $this->expectException(RequestException::class);

        // When
        $this->client->callTool('change_settings', ['workingDays' => [['weekday' => 6, 'worked' => true], ['weekday' => 8, 'worked' => true]]]);
    }
}
