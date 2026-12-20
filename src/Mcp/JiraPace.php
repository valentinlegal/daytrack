<?php

namespace App\Mcp;

use Symfony\Component\Clock\ClockInterface;
use Symfony\Component\DependencyInjection\Attribute\Target;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;

/**
 * Le débit des outils qui font appeler Jira : un client MCP qui boucle ne le martèle pas.
 */
final readonly class JiraPace
{
    public function __construct(
        #[Target('mcp_jira')]
        private RateLimiterFactoryInterface $limiter,
        private ClockInterface $clock,
    ) {
    }

    /**
     * Le refus si ces demandes à Jira dépassent la minute, en disant quand elle finit ; null si
     * elles passent.
     */
    public function refusal(int $requests = 1): ?string
    {
        if (0 === $requests) {
            return null;
        }
        try {
            $limit = $this->limiter->create()->consume($requests);
        } catch (\InvalidArgumentException) {
            // Plus de demandes que la minute n'en permet : elles ne passeraient jamais.
            return 'Trop de tickets à demander à Jira d\'un coup : nommez-en moins.';
        }
        if ($limit->isAccepted()) {
            return null;
        }
        $seconds = max(1, $limit->getRetryAfter()->getTimestamp() - $this->clock->now()->getTimestamp());

        return \sprintf('Trop de demandes à Jira d\'un coup : réessayez dans %d seconde%s.', $seconds, 1 === $seconds ? '' : 's');
    }
}
