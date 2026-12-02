<?php

namespace App\Tests\Support;

use App\Dev\Jira\Catalog;
use App\Dev\Jira\FakeJira;
use App\Dev\Jira\FakeJiraRequest;
use App\Jira\TokenCipher;
use PHPUnit\Framework\Assert;

/**
 * Relier DayTrack au Jira simulé comme le fait la page, et régler ce Jira : un jeton
 * qui ne passe plus, une panne. S'ajoute à ServerApi, ou à DayApi ou FavoriteApi qui le
 * portent, dont il reprend le navigateur.
 */
trait JiraApi
{
    /** Relie DayTrack au Jira simulé, par la route de « Commencer ». */
    protected function linkJira(string $token = Catalog::API_TOKEN, string $site = 'https://jira', string $email = Catalog::ACCOUNT_EMAIL): void
    {
        $this->browser->request('PUT', '/api/jira', server: ['CONTENT_TYPE' => 'application/json'] + self::SAME_ORIGIN, content: json_encode(['site' => $site, 'email' => $email, 'token' => $token], \JSON_THROW_ON_ERROR));
        Assert::assertSame(200, $this->browser->getResponse()->getStatusCode(), (string) $this->browser->getResponse()->getContent());
    }

    protected function fakeJira(): FakeJira
    {
        // Il n'existe que dans le conteneur des tests, que l'analyse ne lit pas.
        $jira = static::getContainer()->get(FakeJira::class); // @phpstan-ignore symfonyContainer.serviceNotFound
        Assert::assertInstanceOf(FakeJira::class, $jira);

        return $jira;
    }

    /**
     * @param array<string, mixed> $body
     */
    protected function simulate(string $path, array $body = []): void
    {
        $status = $this->fakeJira()->handle(new FakeJiraRequest('POST', '/_simulation/'.$path, body: json_encode($body, \JSON_THROW_ON_ERROR)))->status;
        Assert::assertSame(204, $status);
    }

    /**
     * Ce que le Jira simulé a reçu.
     *
     * @return array<mixed>
     */
    protected function jiraState(): array
    {
        return (array) $this->fakeJira()->handle(new FakeJiraRequest('GET', '/_simulation'))->body;
    }

    /** Ce qui chiffre le jeton dans la base, avec la clé de cette installation. */
    protected function cipher(): TokenCipher
    {
        return static::getContainer()->get(TokenCipher::class);
    }

    /** Le jeton tel que la base le garde, chiffré ; null tant que DayTrack n'est pas relié. */
    protected function encryptedToken(): ?string
    {
        $encrypted = $this->connection()->fetchOne('SELECT encrypted_token FROM jira_connection');

        return \is_string($encrypted) ? $encrypted : null;
    }

    /**
     * Le jeton chiffré ne sort pas plus que le jeton, même échappé. Une réponse en
     * échapperait les signes — « \/ » dans un JSON, « &#x3A; » dans un attribut —, jamais
     * les lettres ni les chiffres : sa plus longue suite de lettres et de chiffres le trahit.
     */
    protected static function assertEncryptedTokenNotIn(string $response, string $encrypted): void
    {
        preg_match_all('/[A-Za-z0-9]+/', $encrypted, $runs);
        $longest = array_reduce($runs[0], static fn (string $longest, string $run): string => \strlen($run) > \strlen($longest) ? $run : $longest, '');

        Assert::assertStringNotContainsString($longest, $response, 'Le jeton chiffré, même échappé.');
    }
}
