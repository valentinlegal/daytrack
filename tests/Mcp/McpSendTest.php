<?php

namespace App\Tests\Mcp;

use App\Dev\Jira\Catalog;
use App\Mcp\SendTools;
use App\Tests\Support\DayApi;
use App\Tests\Support\JiraApi;
use App\Tests\Support\McpApi;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;

/**
 * Le client MCP envoie des journées sur Jira par le chemin de la page. Son processus a son Jira
 * simulé à lui : ses tickets qui échouent exprès y font les envois partiels, et la page lit
 * ensuite l'état gardé du jour. Les jours sont de 2020, quelle que soit l'heure des deux.
 */
final class McpSendTest extends WebTestCase
{
    use DayApi {
        setUp as private openDay;
    }
    use JiraApi;
    use McpApi;

    private const string MONDAY = '2020-01-06';
    private const string TUESDAY = '2020-01-07';
    private const string WEDNESDAY = '2020-01-08';

    protected function setUp(): void
    {
        $this->openDay();
        $this->linkJira();
        $this->connect();
    }

    protected function tearDown(): void
    {
        $this->client->disconnect();
        parent::tearDown();
    }

    public function testUneJourneeALObjectifPartEtSeDitEnvoyeeTicketParTicket(): void
    {
        // Given : 7h30 de deux tickets, et une pause.
        $this->write(0, [self::work('09:00', '12:00', 'SHOP-482', 'Mapping'), self::pause('12:00', '13:00'), self::work('13:00', '17:30', 'OPS-12')], self::MONDAY);

        // When
        $answer = $this->sendDays([['date' => self::MONDAY, 'version' => 1]])[0];

        // Then : Jira relu, et la page qui le dit envoyé.
        self::assertSame('sent', self::at($answer, 'status'));
        self::assertSame(['SHOP-482 180 sent', 'OPS-12 270 sent'], self::fates($answer));
        self::assertSame('sent', self::at($this->day(self::MONDAY), 'send', 'state'));
    }

    public function testSousLObjectifLEnvoiAttendLaReponseDeLUtilisateur(): void
    {
        // Given : 1h00 sur 7h30.
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482')], self::MONDAY);

        // When
        $question = $this->sendDays([['date' => self::MONDAY, 'version' => 1]])[0];
        $unanswered = self::at($this->day(self::MONDAY), 'send', 'state');
        $answer = $this->sendDays([['date' => self::MONDAY, 'version' => 1, 'anyway' => true]])[0];

        // Then : rien n'est parti avant la réponse.
        self::assertSame('question', self::at($question, 'status'));
        self::assertSame([['question' => 'objective', 'remaining' => 390]], self::at($question, 'questions'));
        self::assertSame('unsent', $unanswered);
        self::assertSame('sent', self::at($answer, 'status'));
    }

    public function testUnObjectifBaisseLaissePartirLaJourneeSansQuestion(): void
    {
        // Given
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482')], self::MONDAY);
        $this->putObjective(1, 60, self::MONDAY);

        // When
        $answer = $this->sendDays([['date' => self::MONDAY, 'version' => 2]])[0];

        // Then
        self::assertSame('sent', self::at($answer, 'status'));
    }

    public function testCeQuiNArrivePasSeDitTicketParTicketCommeDansLaFenetreDuResultat(): void
    {
        // Given : un ticket arrivé, un fermé, un que Jira n'écrit qu'à moitié, un qu'il ne relit plus.
        $this->write(0, [
            self::work('09:00', '10:00', 'SHOP-482'),
            self::work('10:00', '11:00', Catalog::CLOSED.'-1'),
            self::work('11:00', '12:00', Catalog::HALF.'-1', 'Début'),
            self::work('12:00', '13:00', Catalog::HALF.'-1', 'Fin'),
            self::work('13:00', '14:00', Catalog::MUTE.'-1'),
        ], self::MONDAY);

        // When
        $answer = $this->sendDays([['date' => self::MONDAY, 'version' => 1, 'anyway' => true]])[0];
        $read = self::at($this->call('read_days', ['dates' => [self::MONDAY]]), 'days', 0, 'send');

        // Then : jamais « envoyée », et la lecture suivante le redit.
        self::assertSame('incomplete', self::at($answer, 'status'));
        self::assertSame(['SHOP-482 60 sent', 'FERME-1 60 absent closed', 'MOITIE-1 120 partial unreachable 60', 'MUET-1 60 unverified unverified'], self::fates($answer));
        self::assertSame(self::at($answer, 'day', 'send'), $read);
    }

    public function testChaqueJourRepondPourLuiEtCeluiQuiNAPasAPartirSeRefuse(): void
    {
        // Given : un jour sans rien, un jour changé depuis sa lecture, un jour prêt.
        $this->write(0, [self::work('09:00', '16:30', 'SHOP-482')], self::TUESDAY);
        $this->write(0, [self::work('09:00', '16:30', 'SHOP-482')], self::WEDNESDAY);

        // When : puis le jour parti, une seconde fois.
        $days = $this->sendDays([
            ['date' => self::MONDAY, 'version' => 0],
            ['date' => self::TUESDAY, 'version' => 0],
            ['date' => '2020-02-30', 'version' => 0],
            ['date' => self::WEDNESDAY, 'version' => 1],
            ['date' => self::WEDNESDAY, 'version' => 1],
        ]);

        // Then
        self::assertSame(['refused', 'refused', 'refused', 'sent', 'refused'], array_column($days, 'status'));
        self::assertSame([
            'Rien à envoyer pour ce jour.',
            'La journée a changé depuis sa lecture : relisez-la d\'abord.',
            'Ce jour n\'existe pas au calendrier, ou tombe après la fin du mois prochain.',
            'Cette journée est déjà envoyée, et n\'a pas changé depuis.',
        ], array_map(static fn (int $index): mixed => self::at($days, $index, 'refusals', 0, 'message'), [0, 1, 2, 4]));
        self::assertSame('unsent', self::at($this->day(self::TUESDAY), 'send', 'state'));
    }

    public function testUnTicketRetireDepuisLEnvoiSAnnonceAvantQueSesHeuresQuittentJira(): void
    {
        // Given : deux tickets envoyés, dont un retiré depuis.
        $this->write(0, [self::work('09:00', '16:30', 'SHOP-482'), self::work('16:30', '17:00', 'OPS-7')], self::MONDAY);
        $this->sendDays([['date' => self::MONDAY, 'version' => 1]]);
        $this->write(1, [self::clear('16:30', '17:00')], self::MONDAY);

        // When
        $before = self::at($this->call('read_days', ['dates' => [self::MONDAY]]), 'days', 0);
        $answer = $this->sendDays([['date' => self::MONDAY, 'version' => 2]])[0];

        // Then
        self::assertSame('modified', self::at($before, 'send', 'state'));
        self::assertSame(['OPS-7 0 - retiré'], self::fates(['day' => $before]));
        self::assertSame('sent', self::at($answer, 'status'));
        self::assertSame(['SHOP-482 450 sent', 'OPS-7 0 withdrawn retiré'], self::fates($answer));
    }

    public function testUnTicketRetireQueJiraNeTrouvePlusSeDitMemeSurUneJourneeEnvoyee(): void
    {
        // Given : un ticket envoyé, que le compte ne voit plus ensuite, retiré de la journée.
        $gone = Catalog::VANISHING.'-1';
        $this->write(0, [self::work('09:00', '16:30', 'SHOP-482'), self::work('16:30', '17:00', $gone)], self::MONDAY);
        $this->sendDays([['date' => self::MONDAY, 'version' => 1]]);
        $this->write(1, [self::clear('16:30', '17:00')], self::MONDAY);

        // When
        $answer = $this->sendDays([['date' => self::MONDAY, 'version' => 2]])[0];

        // Then
        self::assertSame('sent', self::at($answer, 'status'));
        self::assertSame(['SHOP-482 450 sent', $gone.' 0 vanished retiré'], self::fates($answer));
    }

    public function testUnEnvoiDejaEnCoursNEnLancePasUnSecond(): void
    {
        // Given : un envoi parti de la page, qui n'a pas fini.
        $this->write(0, [self::work('09:00', '16:30', 'SHOP-482')], self::MONDAY);
        $this->sendDays([['date' => self::MONDAY, 'version' => 1]]);
        $this->write(1, [self::work('16:30', '17:00', 'SHOP-482')], self::MONDAY);
        $this->connection()->executeStatement('UPDATE day_send SET sending_since = ?', [gmdate('Y-m-d H:i:s')]);

        // When
        $answer = $this->sendDays([['date' => self::MONDAY, 'version' => 2]])[0];

        // Then
        self::assertSame('Un envoi de cette journée est déjà en cours.', self::at($answer, 'refusals', 0, 'message'));
    }

    public function testSansJiraRelieRienNePartEtLeClientSaitPourquoiAvantTouteQuestion(): void
    {
        // Given : une journée sous son objectif.
        $this->write(0, [self::work('09:00', '10:00', 'SHOP-482')], self::MONDAY);
        $this->connection()->executeStatement('DELETE FROM jira_connection');

        // When
        $answer = $this->sendDays([['date' => self::MONDAY, 'version' => 1]])[0];

        // Then
        self::assertSame('refused', self::at($answer, 'status'));
        self::assertSame('DayTrack n\'est pas relié à Jira : l\'utilisateur le relie dans les réglages de DayTrack.', self::at($answer, 'refusals', 0, 'message'));
    }

    public function testUnJetonRefuseFaitEchouerLEnvoiEtSeDit(): void
    {
        // Given : le jeton expire, sur le Jira simulé de ce processus-ci.
        $this->write(0, [self::work('09:00', '16:30', 'SHOP-482')], self::MONDAY);
        $this->simulate('jeton', ['refuse' => true]);

        // When
        $answer = static::getContainer()->get(SendTools::class)->sendDays([['date' => self::MONDAY, 'version' => 1]])['days'][0];

        // Then
        self::assertSame('incomplete', self::at($answer, 'status'));
        self::assertSame(['failed', 'refused'], [self::at($answer, 'day', 'send', 'state'), self::at($answer, 'day', 'send', 'failure')]);
        self::assertSame(['SHOP-482 450 absent'], self::fates($answer));
        self::assertNull(self::at($answer, 'day', 'send', 'note'));
    }

    public function testUnRenvoiEnEchecDitCeQueJiraGardeDeLEnvoiDAvant(): void
    {
        // Given : une journée envoyée, puis complétée, et un jeton expiré depuis.
        $this->write(0, [self::work('09:00', '16:30', 'SHOP-482')], self::MONDAY);
        $tools = static::getContainer()->get(SendTools::class);
        $tools->sendDays([['date' => self::MONDAY, 'version' => 1]]);
        $this->write(1, [self::work('16:30', '17:00', 'OPS-7')], self::MONDAY);
        $this->simulate('jeton', ['refuse' => true]);

        // When
        $answer = $tools->sendDays([['date' => self::MONDAY, 'version' => 2]])['days'][0];

        // Then : « absent » ne se lit pas comme si Jira n'avait plus rien.
        self::assertSame('incomplete', self::at($answer, 'status'));
        self::assertSame(['SHOP-482 450 absent', 'OPS-7 30 absent'], self::fates($answer));
        self::assertMatchesRegularExpression('/^Jira garde les heures de l\'envoi du .+ à \d{2}:\d{2}\.$/', self::stringAt($answer, 'day', 'send', 'note'));
    }

    public function testUnClientQuiBoucleNeMarteLePasJira(): void
    {
        // Given : les demandes de la minute épuisées, et une journée prête.
        $this->write(0, [self::work('09:00', '16:30', 'SHOP-482')], self::MONDAY);
        $this->jiraLimiter()->create()->consume(30);

        // When
        $answer = $this->sendDays([['date' => self::MONDAY, 'version' => 1]])[0];

        // Then
        self::assertStringStartsWith('Trop de demandes à Jira d\'un coup : réessayez dans ', self::stringAt($answer, 'refusals', 0, 'message'));
        self::assertSame('unsent', self::at($this->day(self::MONDAY), 'send', 'state'));
    }

    /**
     * @param non-empty-list<array<string, mixed>> $days
     *
     * @return list<array<mixed>>
     */
    private function sendDays(array $days): array
    {
        return self::listAt($this->call('send_days', ['days' => $days]), 'days');
    }

    /**
     * Chaque ticket d'une réponse, d'un coup d'œil : son temps, ce qui en est arrivé, pourquoi,
     * et ce que Jira en a.
     *
     * @return list<string>
     */
    private static function fates(mixed $answer): array
    {
        return array_map(static fn (array $ticket): string => implode(' ', array_filter([
            self::stringAt($ticket, 'ticket'),
            (string) self::intAt($ticket, 'minutes'),
            \is_string($ticket['fate']) ? $ticket['fate'] : '-',
            \is_string($ticket['reason']) ? $ticket['reason'] : '',
            \is_int($ticket['inJira']) ? (string) $ticket['inJira'] : '',
            true === $ticket['removed'] ? 'retiré' : '',
        ], static fn (string $part): bool => '' !== $part)), self::listAt($answer, 'day', 'send', 'tickets'));
    }
}
