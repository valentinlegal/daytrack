<?php

namespace App\Repository;

use App\Database\Lockable;
use App\Database\LocksItsTable;
use App\Entity\Day;
use App\Settings\UserSettings;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\DBAL\Types\Types;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<Day>
 */
final class DayRepository extends ServiceEntityRepository implements Lockable
{
    use LocksItsTable;

    public function __construct(ManagerRegistry $registry, private readonly UserSettings $settings)
    {
        parent::__construct($registry, Day::class);
    }

    /** La journée et ses créneaux, en une requête. */
    public function findWithSlots(\DateTimeImmutable $date): ?Day
    {
        $day = $this->createQueryBuilder('day')
            ->addSelect('slot')
            ->leftJoin('day.slots', 'slot')
            ->where('day.date = :date')
            ->setParameter('date', $date, Types::DATE_IMMUTABLE)
            ->getQuery()
            ->getOneOrNullResult();
        \assert(null === $day || $day instanceof Day);

        return $day;
    }

    /**
     * Les journées de $from à $to compris, et leurs créneaux, en une requête.
     *
     * @return list<Day>
     */
    public function findBetweenWithSlots(\DateTimeImmutable $from, \DateTimeImmutable $to): array
    {
        return $this->createQueryBuilder('day')
            ->addSelect('slot')
            ->leftJoin('day.slots', 'slot')
            ->where('day.date BETWEEN :from AND :to')
            ->setParameter('from', $from, Types::DATE_IMMUTABLE)
            ->setParameter('to', $to, Types::DATE_IMMUTABLE)
            ->orderBy('day.date')
            ->getQuery()
            ->getResult();
    }

    /**
     * Avance la version de la journée, sous le verrou, une fois vérifiée celle que l'onglet
     * a vue (DayOpener), ou pour ce que les récurrences y posent d'elles-mêmes
     * (RecurrencePoser), qu'aucun onglet n'a encore vu. Rend false pour une journée qui n'a
     * pas encore de ligne.
     */
    public function advance(\DateTimeImmutable $date): bool
    {
        return 1 === $this->getEntityManager()->getConnection()->executeStatement(
            'UPDATE day SET version = version + 1 WHERE date = :date',
            ['date' => $date],
            ['date' => Types::DATE_IMMUTABLE],
        );
    }

    /**
     * La journée de ce jour prête à se remplir, sous le verrou : elle naît avec l'objectif
     * habituel du moment — à persister —, ou, vide et sans objectif choisi, elle le reprend
     * comme une journée qui naît. Remplie, elle ne le suivrait plus. Lu sous le verrou, un
     * objectif habituel changé dans un autre onglet vaut pour elle.
     */
    public function toFill(?Day $day, \DateTimeImmutable $date): Day
    {
        if (null === $day) {
            return new Day($date, $this->settings->habitualObjective());
        }
        if ($day->followsHabitual()) {
            $day->objective = $this->settings->habitualObjective();
        }

        return $day;
    }
}
