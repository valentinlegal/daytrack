<?php

namespace App\Tests\Database;

use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Schema\Schema;
use DoctrineMigrations\Version20261211111621;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

require_once \dirname(__DIR__, 2).'/migrations/Version20261211111621.php';

/**
 * La migration qui donne à chaque jour de la semaine son objectif habituel, jouée sur une
 * table des réglages d'avant elle, dans une base en mémoire : la base de test n'est pas
 * touchée.
 */
final class HabitualObjectivesMigrationTest extends TestCase
{
    public function testChaqueJourPrendLObjectifHabituelDAvant(): void
    {
        // Given : les réglages tels que les a créés leur première migration.
        $connection = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $connection->executeStatement('CREATE TABLE settings (id BLOB NOT NULL, single SMALLINT NOT NULL, habitual_objective SMALLINT NOT NULL, working_days CLOB NOT NULL, PRIMARY KEY (id))');
        $connection->executeStatement('CREATE UNIQUE INDEX UNIQ_E545A0C5CAA72719 ON settings (single)');
        $connection->executeStatement("INSERT INTO settings (id, single, habitual_objective, working_days) VALUES (X'01', 1, 390, '[1,2,3,4]')");

        // When
        $migration = new Version20261211111621($connection, new NullLogger());
        $migration->up(new Schema());
        foreach ($migration->getSql() as $query) {
            $connection->executeStatement($query->getStatement());
        }

        // Then
        self::assertSame(
            [['objectives' => '[390,390,390,390,390,390,390]', 'working_days' => '[1,2,3,4]']],
            $connection->fetchAllAssociative('SELECT objectives, working_days FROM settings'),
        );
    }
}
