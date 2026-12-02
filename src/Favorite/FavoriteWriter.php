<?php

namespace App\Favorite;

use App\Api\ApiError;
use App\Api\Refusal;
use App\Database\LockedTransaction;
use App\Entity\Favorite;
use App\Repository\FavoriteRepository;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Le seul chemin par lequel la liste des favoris s'écrit.
 *
 * Chaque geste passe en entier ou pas du tout, l'un après l'autre : deux onglets qui
 * ajoutent le même ticket au même instant n'en font pas deux favoris. Après chacun,
 * les places vont de 0 à la fin, sans double ni trou.
 */
final readonly class FavoriteWriter
{
    public function __construct(
        private EntityManagerInterface $entityManager,
        private LockedTransaction $transaction,
        private FavoriteRepository $favorites,
    ) {
    }

    /**
     * @param int $position sa place, 0 en haut ; au-delà de la fin, il va en bas
     *
     * @throws DuplicateFavorite
     */
    public function add(string $ticket, ?string $name, int $position): void
    {
        $this->write(function (array $list) use ($ticket, $name, $position): array {
            foreach ($list as $favorite) {
                if ($favorite->ticket === $ticket) {
                    throw new DuplicateFavorite($ticket);
                }
            }
            $favorite = new Favorite($ticket, $name, $position);
            $this->entityManager->persist($favorite);
            array_splice($list, min($position, \count($list)), 0, [$favorite]);

            return $list;
        });
    }

    /**
     * @throws Refusal le favori n'existe plus : un autre onglet l'a retiré
     */
    public function rename(Uuid $id, ?string $name): void
    {
        $this->write(static function (array $list) use ($id, $name): array {
            $favorite = self::find($list, $id) ?? throw new Refusal(ApiError::NotFound);
            $favorite->name = $name;

            return $list;
        });
    }

    /**
     * @throws Refusal le favori n'existe plus
     */
    public function remove(Uuid $id): void
    {
        $this->write(function (array $list) use ($id): array {
            $favorite = self::find($list, $id) ?? throw new Refusal(ApiError::NotFound);
            $this->entityManager->remove($favorite);

            return array_values(array_filter($list, static fn (Favorite $other): bool => $other !== $favorite));
        });
    }

    /**
     * @param list<Uuid> $ids toute la liste, dans son nouvel ordre
     *
     * @throws Refusal ce ne sont plus les favoris de la liste : un autre onglet l'a changée
     */
    public function reorder(array $ids): void
    {
        $this->write(static function (array $list) use ($ids): array {
            if (\count($ids) !== \count($list)) {
                throw new Refusal(ApiError::Stale);
            }
            $ordered = [];
            foreach ($ids as $id) {
                $favorite = self::find($list, $id);
                if (null === $favorite || \in_array($favorite, $ordered, true)) {
                    throw new Refusal(ApiError::Stale);
                }
                $ordered[] = $favorite;
            }

            return $ordered;
        });
    }

    /**
     * @param \Closure(list<Favorite>): list<Favorite> $gesture la liste dans son nouvel ordre
     */
    private function write(\Closure $gesture): void
    {
        $this->transaction->run($this->favorites, function () use ($gesture): void {
            // Lue sous le verrou, la liste est la dernière.
            foreach ($gesture($this->favorites->ordered()) as $position => $favorite) {
                $favorite->position = $position;
            }
        });
    }

    /**
     * @param list<Favorite> $list
     */
    private static function find(array $list, Uuid $id): ?Favorite
    {
        foreach ($list as $favorite) {
            if ($favorite->id->equals($id)) {
                return $favorite;
            }
        }

        return null;
    }
}
