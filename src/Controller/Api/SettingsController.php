<?php

namespace App\Controller\Api;

use App\Api\Input\HabitualObjectiveInput;
use App\Api\Input\TintInput;
use App\Api\Input\WorkingDayInput;
use App\Api\JsonPayload;
use App\Api\Refusal;
use App\Settings\HabitualObjectives;
use App\Settings\UserSettings;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Routing\Requirement\Requirement;
use Symfony\Component\Uid\Uuid;

/**
 * Les réglages enregistrés par DayTrack : l'objectif habituel de chaque jour, les jours
 * travaillés et la teinte des types de ticket. Ils s'appliquent sans bouton, un à la fois.
 *
 * Chaque réponse rend tous les réglages, tels que la base les tient : un onglet resté
 * ouvert s'y remet, et ne défait rien de ce qu'un autre a réglé entre-temps.
 */
#[Route('/api/settings', format: 'json')]
final class SettingsController extends AbstractController
{
    public function __construct(
        private readonly UserSettings $settings,
        private readonly HabitualObjectives $objectives,
    ) {
    }

    #[Route('', name: 'api_settings_show', methods: ['GET'])]
    public function show(): JsonResponse
    {
        return $this->json($this->settings->toArray());
    }

    /** Le jour de la semaine ISO, du lundi (1) au dimanche (7). */
    #[Route('/habitual-objective/{day}', name: 'api_settings_objective', requirements: ['day' => '[1-7]'], methods: ['PUT'])]
    public function setHabitualObjective(int $day, #[JsonPayload] HabitualObjectiveInput $input): JsonResponse
    {
        $this->objectives->set($day, $input->objective);

        return $this->json($this->settings->toArray());
    }

    /** Le jour de la semaine ISO, du lundi (1) au dimanche (7). */
    #[Route('/working-days/{day}', name: 'api_settings_working_day', requirements: ['day' => '[1-7]'], methods: ['PUT'])]
    public function setWorkingDay(int $day, #[JsonPayload] WorkingDayInput $input): JsonResponse
    {
        $this->settings->setWorkingDay($day, $input->worked);

        return $this->json($this->settings->toArray());
    }

    #[Route('/issue-types/{id}', name: 'api_settings_issue_type', requirements: ['id' => Requirement::UUID], methods: ['PUT'])]
    public function recolor(Uuid $id, #[JsonPayload] TintInput $input): JsonResponse
    {
        try {
            $this->settings->recolor($id, $input->color);
        } catch (Refusal $refusal) {
            return $this->json($refusal->body() + $this->settings->toArray(), $refusal->getStatusCode());
        }

        return $this->json($this->settings->toArray());
    }
}
