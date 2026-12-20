<?php

namespace App\Mcp;

use Mcp\Event\RequestEvent;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Contracts\Service\ResetInterface;

/**
 * Le serveur MCP reste lancé tant que son client lui parle : avant chaque demande, ses
 * services repartent à neuf, comme ceux de FrankenPHP entre deux requêtes. Sans quoi
 * Doctrine rendrait une journée telle qu'il l'a lue la première fois, sans ce que la page
 * y a changé depuis.
 */
#[AsEventListener]
final readonly class FreshServices
{
    public function __construct(
        #[Autowire(service: 'services_resetter')]
        private ResetInterface $resetter,
    ) {
    }

    public function __invoke(RequestEvent $event): void
    {
        $this->resetter->reset();
    }
}
