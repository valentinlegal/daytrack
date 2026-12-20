<?php

namespace App\Tests\Sending;

use App\Sending\TicketFailure;
use App\Sending\TicketFate;
use App\Tests\Support\ReadsJson;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class TicketFateTest extends TestCase
{
    use ReadsJson;

    /**
     * @param array<mixed> $case
     */
    #[DataProvider('cases')]
    public function testLeSortDUnTicketEstCeluiQueDitLEcran(array $case): void
    {
        $failure = null === $case['failure'] ? null : TicketFailure::from(self::stringAt($case, 'failure'));
        $inJira = null === $case['inJira'] ? null : self::intAt($case, 'inJira');

        self::assertSame(self::stringAt($case, 'fate'), TicketFate::of($failure, $inJira, true === $case['vanished'])->value);
    }

    /**
     * @return iterable<string, array{array<mixed>}>
     */
    public static function cases(): iterable
    {
        return self::casesOf('ticket-fates.json', 'cases');
    }
}
