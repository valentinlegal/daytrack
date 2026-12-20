<?php

namespace App\Mcp;

use App\Api\Input\EntryText;
use App\Entity\Favorite;
use App\Jira\TicketBook;
use App\Repository\FavoriteRepository;
use Mcp\Capability\Attribute\McpTool;
use Mcp\Capability\Attribute\Schema;
use Mcp\Exception\ToolCallException;
use Mcp\Schema\ToolAnnotations;
use Symfony\Component\Validator\Constraints as Assert;
use Symfony\Component\Validator\Validator\ValidatorInterface;

/**
 * Les tickets pour le client MCP : les favoris de l'utilisateur, et ce que Jira dit d'un
 * ticket, comme la fenêtre d'un bloc le demande.
 */
final readonly class TicketTools
{
    public function __construct(
        private FavoriteRepository $favorites,
        private TicketBook $tickets,
        private JiraPace $pace,
        private ValidatorInterface $validator,
    ) {
    }

    /**
     * @return array{favorites: list<array{ticket: string, name: ?string, title: ?string}>}
     */
    #[McpTool(
        name: 'list_favorites',
        description: 'The user\'s favorite tickets, in their order: the Jira key, the name the user gave it if any, and its Jira title.',
        annotations: new ToolAnnotations(readOnlyHint: true, openWorldHint: false),
    )]
    #[Schema(additionalProperties: false)]
    public function favorites(): array
    {
        $ordered = $this->favorites->ordered();
        $known = $this->tickets->describe(array_map(static fn (Favorite $favorite): string => $favorite->ticket, $ordered));

        return ['favorites' => array_map(static fn (Favorite $favorite): array => [
            'ticket' => $favorite->ticket,
            'name' => $favorite->name,
            'title' => $known[$favorite->ticket]['title'] ?? null,
        ], $ordered)];
    }

    /**
     * @return array{key: string, status: string, title: ?string, type: ?string}
     */
    #[McpTool(
        name: 'check_ticket',
        description: 'Asks Jira whether a ticket exists, by its key, and gives its title and type; a ticket DayTrack described less than an hour ago is answered without asking Jira again. "status" is "found"; "not_found"; "refused" when Jira refuses the user\'s token, or "missing_scope" when the token lacks a permission, both to be fixed by the user in DayTrack\'s settings; or "unreachable" when Jira does not answer or DayTrack is linked to no Jira, the title then being the last one DayTrack knew. A key not shaped like SHOP-482 is refused, as on screen. Take the key from a ticket\'s address yourself: ".../browse/SHOP-482" is SHOP-482.',
        annotations: new ToolAnnotations(readOnlyHint: true, openWorldHint: true),
    )]
    #[Schema(additionalProperties: false)]
    public function check(
        #[Schema(description: 'A Jira key, such as SHOP-482.')]
        string $key,
    ): array {
        // Réécrit et jugé comme une saisie, avant de rien demander à Jira.
        $key = EntryText::ticket($key);
        $refusals = $this->validator->validate($key, [new Assert\NotBlank(message: 'Indiquez un ticket.'), ...EntryText::ticketConstraints()]);
        if (\count($refusals) > 0) {
            throw new ToolCallException((string) $refusals->get(0)->getMessage());
        }
        $paced = $this->pace->refusal();
        if (null !== $paced) {
            throw new ToolCallException($paced);
        }

        $lookup = $this->tickets->lookup((string) $key)->toArray();

        return ['key' => (string) $key, 'status' => $lookup['status'], 'title' => $lookup['ticket']['title'] ?? null, 'type' => $lookup['ticket']['type'] ?? null];
    }
}
