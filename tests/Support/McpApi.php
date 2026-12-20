<?php

namespace App\Tests\Support;

use Mcp\Client;
use Mcp\Client\Transport\StdioTransport;
use Mcp\Schema\Content\TextContent;
use Mcp\Schema\Enum\ProtocolVersion;
use Mcp\Schema\Result\CallToolResult;
use PHPUnit\Framework\Assert;
use Symfony\Component\Clock\Clock;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;

/**
 * Parler au serveur MCP tel que le client MCP le lance : « mcp:server daytrack », sur STDIO,
 * dans un processus à part et sur la base des tests, avec son horloge et son Jira simulé à lui.
 */
trait McpApi
{
    private Client $client;

    private function connect(): void
    {
        // Le débit se compte entre les processus, et d'un test à l'autre.
        $this->jiraLimiter()->create()->reset();
        // La révision à poignée de main garde une session d'un appel à l'autre : la plus
        // exigeante pour un serveur qui reste lancé.
        $this->client = Client::builder()->setClientInfo('tests', '1.0')->setProtocolVersion(ProtocolVersion::V2025_11_25)->setRequestTimeout(10)->build();
        $this->client->connect(new StdioTransport('php', ['bin/console', 'mcp:server', 'daytrack'], self::$kernel?->getProjectDir(), ['APP_ENV' => 'test', 'SHELL_VERBOSITY' => '-1'] + getenv()));
    }

    /**
     * @param array<string, mixed> $arguments
     *
     * @return array<mixed>
     */
    private function call(string $tool, array $arguments = []): array
    {
        $result = $this->client->callTool($tool, $arguments);
        Assert::assertFalse($result->isError, self::text($result));
        Assert::assertIsArray($result->structuredContent);

        return $result->structuredContent;
    }

    private static function text(CallToolResult $result): string
    {
        return implode("\n", array_map(static fn (object $content): string => $content instanceof TextContent && \is_string($content->text) ? $content->text : '', $result->content));
    }

    private function jiraLimiter(): RateLimiterFactoryInterface
    {
        return static::getContainer()->get('limiter.mcp_jira');
    }

    private function version(string $date): int
    {
        $version = self::at($this->call('read_days', ['dates' => [$date]]), 'days', 0, 'version');
        self::assertIsInt($version);

        return $version;
    }

    /**
     * Les blocs que le client lit, une flèche à ceux qu'une récurrence pose ou prévoit.
     *
     * @return list<string>
     */
    private function shown(string $date): array
    {
        return self::arrowed(self::listAt($this->call('read_days', ['dates' => [$date]]), 'days', 0, 'blocks'));
    }

    /**
     * @param array<mixed> $blocks
     *
     * @return list<string>
     */
    private static function arrowed(array $blocks): array
    {
        return array_map(
            static fn (string $block, mixed $recurrence): string => $block.(null !== $recurrence ? ' ↻' : ''),
            self::blocks(['blocks' => $blocks]),
            array_column($blocks, 'recurrence'),
        );
    }

    /** Un lundi à venir, au moins après-demain : aujourd'hui pour la page comme pour le client. */
    private static function monday(int $weeks = 0): string
    {
        $timezone = $_SERVER['DAYTRACK_TIMEZONE'];
        self::assertIsString($timezone);

        return Clock::get()->now()->setTimezone(new \DateTimeZone($timezone))->modify('+1 day')->modify('next monday')->modify(\sprintf('+%d weeks', $weeks))->format('Y-m-d');
    }
}
