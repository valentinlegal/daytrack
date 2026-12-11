<?php

namespace App\Repository;

use App\Database\Lockable;
use App\Database\LocksItsTable;
use App\Entity\Settings;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\ORM\Query;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<Settings>
 */
final class SettingsRepository extends ServiceEntityRepository implements Lockable
{
    use LocksItsTable;

    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, Settings::class);
    }

    /** Les réglages tels que la base les tient, ou null tant qu'aucun n'a changé. */
    public function current(): ?Settings
    {
        $settings = $this->createQueryBuilder('settings')
            ->getQuery()
            ->setHint(Query::HINT_REFRESH, true)
            ->getOneOrNullResult();

        return $settings instanceof Settings ? $settings : null;
    }

    /**
     * Les réglages à changer, sous le verrou (LockedTransaction) : la ligne naît à la première
     * écriture, et deux onglets ne créent pas chacun la leur.
     */
    public function toChange(): Settings
    {
        $settings = $this->current();
        if (null === $settings) {
            $settings = new Settings();
            $this->getEntityManager()->persist($settings);
        }

        return $settings;
    }
}
