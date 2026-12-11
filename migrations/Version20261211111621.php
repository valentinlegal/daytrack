<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Un objectif habituel par jour de la semaine, du lundi au dimanche : chacun prend
 * l'objectif habituel d'avant. Une base sans ligne de réglages n'a rien à reprendre.
 *
 * La table se recrée : rien n'y renvoie par clé étrangère. Revenir en arrière garde
 * l'objectif du lundi.
 */
final class Version20261211111621 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Un objectif habituel par jour de la semaine';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TEMPORARY TABLE __temp__settings AS SELECT id, single, working_days, habitual_objective FROM settings');
        $this->addSql('DROP TABLE settings');
        $this->addSql('CREATE TABLE settings (id BLOB NOT NULL, single SMALLINT NOT NULL, working_days CLOB NOT NULL, objectives CLOB NOT NULL, PRIMARY KEY (id))');
        $this->addSql('INSERT INTO settings (id, single, working_days, objectives) SELECT id, single, working_days, json_array(habitual_objective, habitual_objective, habitual_objective, habitual_objective, habitual_objective, habitual_objective, habitual_objective) FROM __temp__settings');
        $this->addSql('DROP TABLE __temp__settings');
        $this->addSql('CREATE UNIQUE INDEX UNIQ_E545A0C5CAA72719 ON settings (single)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('CREATE TEMPORARY TABLE __temp__settings AS SELECT id, single, working_days, objectives FROM settings');
        $this->addSql('DROP TABLE settings');
        $this->addSql('CREATE TABLE settings (id BLOB NOT NULL, single SMALLINT NOT NULL, working_days CLOB NOT NULL, habitual_objective SMALLINT NOT NULL, PRIMARY KEY (id))');
        $this->addSql('INSERT INTO settings (id, single, working_days, habitual_objective) SELECT id, single, working_days, json_extract(objectives, \'$[0]\') FROM __temp__settings');
        $this->addSql('DROP TABLE __temp__settings');
        $this->addSql('CREATE UNIQUE INDEX UNIQ_E545A0C5CAA72719 ON settings (single)');
    }
}
