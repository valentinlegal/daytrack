<?php

namespace App\Controller\Api;

use App\Api\Input\JiraConnectionInput;
use App\Api\JsonPayload;
use App\Jira\JiraAccount;
use App\Jira\JiraLink;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;

/**
 * La connexion à Jira : la lire, la tester, la garder, savoir si elle tient.
 *
 * Le jeton n'y entre que dans un sens : aucune réponse ne le rend, pas même chiffré, pas
 * même dans un refus. Un refus se dit sous le champ qu'il concerne : le jeton, ou
 * l'adresse quand Jira n'y répond pas.
 */
#[Route('/api/jira', format: 'json')]
final class JiraController extends AbstractController
{
    public function __construct(
        private readonly JiraLink $link,
    ) {
    }

    #[Route('', name: 'api_jira_show', methods: ['GET'])]
    public function show(): JsonResponse
    {
        return $this->state();
    }

    /** « Tester la connexion », sur la page de bienvenue : rien n'est gardé. */
    #[Route('/test', name: 'api_jira_test', methods: ['POST'])]
    public function test(#[JsonPayload] JiraConnectionInput $input): JsonResponse
    {
        $connected = $this->link->test($input->address(), $input->email(), $input->token);

        return $this->json(['account' => $connected->account->name]);
    }

    /** « Commencer » et « Enregistrer » : la connexion se teste, puis se garde si elle marche. */
    #[Route('', name: 'api_jira_link', methods: ['PUT'])]
    public function link(#[JsonPayload] JiraConnectionInput $input): JsonResponse
    {
        $this->link->link($input->address(), $input->email(), $input->token);

        return $this->state();
    }

    /**
     * Le jeton enregistré passe-t-il toujours ? L'écran le demande à son ouverture, et
     * la réponse décide du bandeau.
     */
    #[Route('/check', name: 'api_jira_check', methods: ['POST'])]
    public function check(): JsonResponse
    {
        $outcome = $this->link->check();

        return $this->json([
            'status' => match (true) {
                null === $outcome => 'not_linked',
                $outcome instanceof JiraAccount => 'connected',
                default => $outcome->value,
            },
            'account' => $outcome instanceof JiraAccount ? $outcome->name : null,
            'missingScopes' => $this->link->current()->missingScopes ?? [],
        ]);
    }

    private function state(): JsonResponse
    {
        $connection = $this->link->current();

        return $this->json(null === $connection ? ['linked' => false] : [
            'linked' => true,
            'site' => $connection->site,
            'email' => $connection->email,
            'account' => $connection->accountName,
            'refusal' => $connection->refusal?->value,
            'missingScopes' => $connection->missingScopes,
        ]);
    }
}
