<?php

namespace App\Api;

use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * La seule façon dont le serveur refuse ce qu'il juge une fois la saisie validée — une
 * journée changée ailleurs, un jour non travaillé, une connexion que Jira refuse… : son
 * code, et pour une saisie, le champ sous lequel l'écran dit son message.
 * ApiErrorListener le rend ; un contrôleur qui rend aussi l'état à jour, pour que l'écran
 * s'y remette, le rattrape et l'y joint.
 *
 * Chaque refus nommé en hérite et écrit lui-même son message.
 */
class Refusal extends HttpException
{
    public function __construct(
        public readonly ApiError $error,
        public readonly ?string $field = null,
        string $message = '',
    ) {
        parent::__construct($error->status(), $message);
    }

    /**
     * @return array{error: string, violations?: list<array{field: string, message: string}>}
     */
    public function body(): array
    {
        return $this->error->body() + (null === $this->field ? [] : ['violations' => [['field' => $this->field, 'message' => $this->getMessage()]]]);
    }
}
