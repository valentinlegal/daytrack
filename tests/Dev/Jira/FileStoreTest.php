<?php

namespace App\Tests\Dev\Jira;

use App\Dev\Jira\FileStore;
use App\Dev\Jira\State;
use PHPUnit\Framework\TestCase;

/**
 * L'état du Jira simulé du développement, dans son fichier.
 */
final class FileStoreTest extends TestCase
{
    private string $path;

    protected function setUp(): void
    {
        $this->path = sys_get_temp_dir().'/daytrack-filestore-'.bin2hex(random_bytes(6)).'.json';
    }

    protected function tearDown(): void
    {
        if (is_file($this->path)) {
            unlink($this->path);
        }
    }

    public function testLaRemiseAZeroRepartDUnEtatNeufPannesComprises(): void
    {
        // Given : un jeton refusé, une panne et un ticket muet posés à la main
        $store = new FileStore($this->path);
        $store->update(static function (State $state): void {
            $state->tokensRefused = true;
            $state->down = true;
            $state->mute = ['MUET-1' => 1];
            $state->nextId = 10042;
        });

        // When
        $store->reset();

        // Then
        self::assertSame((new State())->toArray(), $store->update(static fn (State $state): array => $state->toArray()));
    }
}
