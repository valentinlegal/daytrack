<?php

namespace App\Controller\Api;

use App\Api\Input\ObjectiveInput;
use App\Api\Input\RecurrenceInput;
use App\Api\Input\SendInput;
use App\Api\Input\SlotsInput;
use App\Api\JsonPayload;
use App\Api\Refusal;
use App\Day\DayReader;
use App\Day\DayWriter;
use App\Day\UserCalendar;
use App\Recurrence\UntilChange;
use App\Sending\DaySender;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Une journée : la lire, y poser un geste, changer son objectif, l'envoyer sur Jira.
 *
 * Une écriture porte la version de la journée qu'elle a vue. Si la journée a changé
 * depuis, dans un autre onglet, rien n'est écrit : la réponse 409 rend la journée à
 * jour, pour que l'écran se remette dessus. Tout refus qui ne tient à aucun champ la
 * rend de même.
 */
#[Route('/api/days/{date}', requirements: ['date' => '\d{4}-\d{2}-\d{2}'], format: 'json')]
final class DayController extends AbstractController
{
    public function __construct(
        private readonly DayReader $reader,
        private readonly DayWriter $writer,
        private readonly DaySender $sender,
        private readonly UserCalendar $calendar,
    ) {
    }

    #[Route('', name: 'api_day_show', methods: ['GET'])]
    public function show(string $date): JsonResponse
    {
        return $this->json($this->reader->view($this->open($date))->toArray());
    }

    #[Route('/slots', name: 'api_day_slots', methods: ['PATCH'])]
    public function changeSlots(string $date, #[JsonPayload] SlotsInput $input): JsonResponse
    {
        $day = $this->open($date);

        try {
            $written = $this->writer->changeSlots($day, $input->version, $input->quarters(), $input->links(), $input->rewinds(), $input->restores, $input->detached());
        } catch (Refusal $refusal) {
            return $this->refused($refusal, $day);
        }

        return $this->json((null === $written ? $this->reader->view($day) : $this->reader->viewOf($written))->toArray());
    }

    /**
     * « Enregistrer » dans la fenêtre d'un bloc, la case « Récurrence » cochée ou décochée :
     * la journée écrite, et les fins des récurrences touchées, avant et après, qu'annuler
     * leur rendra.
     */
    #[Route('/recurrence', name: 'api_day_recurrence', methods: ['PUT'])]
    public function saveRecurrence(string $date, #[JsonPayload] RecurrenceInput $input): JsonResponse
    {
        $day = $this->open($date);

        try {
            $saved = $this->writer->saveRecurrence($day, $input->version, $input->quarters(), $input->spec(), $input->replaced(), $input->followed());
        } catch (Refusal $refusal) {
            return $this->refused($refusal, $day);
        }

        $view = null === $saved->day ? $this->reader->view($day) : $this->reader->viewOf($saved->day);

        return $this->json($view->toArray() + [
            'untils' => array_map(static fn (UntilChange $until): array => $until->toArray(), $saved->untils),
        ]);
    }

    #[Route('/objective', name: 'api_day_objective', methods: ['PUT'])]
    public function setObjective(string $date, #[JsonPayload] ObjectiveInput $input): JsonResponse
    {
        $day = $this->open($date);

        try {
            $written = $this->writer->setObjective($day, $input->version, $input->objective);
        } catch (Refusal $refusal) {
            return $this->refused($refusal, $day);
        }

        return $this->json($this->reader->viewOf($written)->toArray());
    }

    /**
     * Envoie la journée sur Jira, telle que la confirmation l'a montrée, et la rend avec
     * ce que l'envoi a donné. Un envoi déjà en cours, une journée qui n'a rien à envoyer
     * ou un DayTrack relié à aucun Jira la rendent telle qu'elle est, sans rien écrire.
     */
    #[Route('/send', name: 'api_day_send', methods: ['POST'])]
    public function send(string $date, #[JsonPayload] SendInput $input): JsonResponse
    {
        $day = $this->open($date);

        // L'envoi va jusqu'au bout et se garde, même si l'onglet se ferme : il en
        // resterait sinon des heures dans Jira que la journée ne connaîtrait pas. Le
        // serveur garde l'application en mémoire d'une requête à l'autre : les deux
        // réglages reviennent ensuite à ce qu'ils étaient.
        $ignoredAbort = ignore_user_abort(true);
        $timeLimit = (int) ini_get('max_execution_time');
        set_time_limit(DaySender::TIME_LIMIT);

        try {
            $this->sender->send($day, $input->version);
        } catch (Refusal $refusal) {
            return $this->refused($refusal, $day);
        } finally {
            ignore_user_abort((bool) $ignoredAbort);
            set_time_limit($timeLimit);
        }

        return $this->json($this->reader->view($day)->toArray());
    }

    /** Le jour de l'adresse, s'il existe au calendrier et ne tombe pas trop loin devant. */
    private function open(string $date): \DateTimeImmutable
    {
        return $this->calendar->open($date) ?? throw $this->createNotFoundException();
    }

    /** Un refus sous un champ se dit seul ; tout autre rend aussi la journée à jour. */
    private function refused(Refusal $refusal, \DateTimeImmutable $date): JsonResponse
    {
        $day = null === $refusal->field ? ['day' => $this->reader->view($date)->toArray()] : [];

        return $this->json($refusal->body() + $day, $refusal->getStatusCode());
    }
}
