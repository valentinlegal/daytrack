<?php

namespace App\Repository;

use App\Entity\RecurrenceSkip;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * Les fois sautées des récurrences. Elles s'écrivent avec leur récurrence, par
 * RecurrenceRepository.
 *
 * @extends ServiceEntityRepository<RecurrenceSkip>
 */
final class RecurrenceSkipRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, RecurrenceSkip::class);
    }
}
