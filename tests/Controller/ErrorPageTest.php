<?php

namespace App\Tests\Controller;

use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\DomCrawler\Crawler;
use Symfony\Component\ErrorHandler\ErrorRenderer\ErrorRendererInterface;
use Symfony\Component\ErrorHandler\Exception\FlattenException;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\HttpKernel\Exception\MethodNotAllowedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\Kernel;

/**
 * La page d'une erreur, hors de l'API, telle que la rend Symfony hors du développement.
 *
 * En développement et en test, Symfony montre à sa place sa page de débogage. Ces tests la
 * demandent comme son aperçu (/_error/404) : sur une requête qui dit showException=false.
 * Un noyau sans débogage ne relirait jamais son cache sur le poste. L'image publiée, elle,
 * la sert pour de bon sur une adresse inconnue.
 */
final class ErrorPageTest extends KernelTestCase
{
    /** Une adresse qui porte un faux message : la page ne doit jamais le redire. */
    private const string LURE = '/Votre-jeton-a-expire-appelez-le-0102030405';

    public function testUneAdresseInconnueMeneALaPageIntrouvable(): void
    {
        $page = $this->renderPage(new NotFoundHttpException('No route found for "GET '.self::LURE.'"'));

        self::assertSame(404, $page->getStatusCode());
        $html = new Crawler($page->getAsString());
        self::assertSame('DayTrack, page introuvable', $html->filter('title')->text());
        self::assertSame('Erreur 404', $html->filter('.error-code')->text());
        self::assertSame('Page introuvable', $html->filter('h1')->text());
        self::assertSame("Aucune page de DayTrack n'a cette adresse.", $html->filter('.error-lead')->text());
        self::assertSame(['Retour à la journée' => '/'], $this->links($html));
    }

    public function testUneAutreDemandeRefuseeMeneADemandeRefusee(): void
    {
        $page = $this->renderPage(new MethodNotAllowedHttpException(['GET']));

        self::assertSame(405, $page->getStatusCode());
        $html = new Crawler($page->getAsString());
        self::assertSame('DayTrack, demande refusée', $html->filter('title')->text());
        self::assertSame('Erreur 405', $html->filter('.error-code')->text());
        self::assertSame('Demande refusée', $html->filter('h1')->text());
        self::assertSame('DayTrack ne peut pas traiter cette demande.', $html->filter('.error-lead')->text());
        self::assertSame(['Retour à la journée' => '/'], $this->links($html));
    }

    public function testUnePanneMeneALErreurDuServeur(): void
    {
        $page = $this->renderPage(new \RuntimeException('La base ne répond plus.'));

        self::assertSame(500, $page->getStatusCode());
        $html = new Crawler($page->getAsString());
        self::assertSame('DayTrack, erreur du serveur', $html->filter('title')->text());
        self::assertSame('Erreur 500', $html->filter('.error-code')->text());
        self::assertSame('Erreur du serveur', $html->filter('h1')->text());
        // Une adresse vide redemande la page telle quelle.
        self::assertSame(['Retour à la journée' => '/', 'Recharger la page' => ''], $this->links($html));
        self::assertSame('docker compose logs daytrack', $html->filter('pre')->text());
    }

    /** @return iterable<string, array{\Throwable}> */
    public static function errors(): iterable
    {
        $secret = new \RuntimeException('Jeton-de-test-0102 dans /app/src/Jira/JiraClient.php', previous: new \LogicException('Cause cachée'));

        yield 'adresse inconnue' => [new NotFoundHttpException('No route found for "GET '.self::LURE.'"', $secret)];
        yield 'demande refusée' => [new MethodNotAllowedHttpException(['GET'], previous: $secret)];
        yield 'panne' => [$secret];
    }

    /**
     * Ni l'adresse demandée, ni le message de l'erreur, ni sa cause, ni un chemin de
     * fichier, ni une version : la page ne dit que le code.
     */
    #[DataProvider('errors')]
    public function testLaPageNeDitRienDeLErreur(\Throwable $exception): void
    {
        $installed = trim((string) file_get_contents(\dirname(__DIR__, 2).'/version.txt'));

        $content = $this->renderPage($exception)->getAsString();

        foreach (['Votre-jeton', 'Jeton-de-test', 'Cause cachée', 'Symfony', 'Exception', 'vendor/', 'src/', Kernel::VERSION, $installed] as $leak) {
            self::assertStringNotContainsString($leak, $content);
        }
    }

    /** La page de DayTrack appelle l'API en JSON : une panne y répond en JSON, pas par une page. */
    public function testUnePanneDeLApiResteEnJson(): void
    {
        $page = $this->renderForApi(new \RuntimeException('La base ne répond plus.'));

        self::assertSame(500, $page->getStatusCode());
        $body = json_decode($page->getAsString(), true, flags: \JSON_THROW_ON_ERROR);
        self::assertIsArray($body);
        self::assertSame(500, $body['status']);
        self::assertStringNotContainsString('La base', $page->getAsString());
    }

    /**
     * L'erreur rendue en page, comme Symfony la rend à un navigateur qui demande LURE. Par
     * error_renderer.html : sous PHPUnit, error_renderer prendrait celui de la ligne de
     * commande.
     */
    private function renderPage(\Throwable $exception): FlattenException
    {
        return $this->renderer('error_renderer.html', self::LURE, 'text/html')->render($exception);
    }

    /** L'erreur rendue à la page de DayTrack, qui appelle l'API en JSON. */
    private function renderForApi(\Throwable $exception): FlattenException
    {
        return $this->renderer('error_renderer', '/api/days/2026-10-06', 'application/json')->render($exception);
    }

    private function renderer(string $service, string $uri, string $accept): ErrorRendererInterface
    {
        $request = Request::create($uri, server: ['HTTP_ACCEPT' => $accept]);
        $request->attributes->set('showException', false);
        self::getContainer()->get(RequestStack::class)->push($request);

        $renderer = self::getContainer()->get($service);
        self::assertInstanceOf(ErrorRendererInterface::class, $renderer);

        return $renderer;
    }

    /** @return array<string, string> le libellé de chaque lien de la page, et son adresse */
    private function links(Crawler $html): array
    {
        $links = [];
        foreach ($html->filter('a') as $link) {
            \assert($link instanceof \DOMElement);
            $links[trim($link->textContent)] = $link->getAttribute('href');
        }

        return $links;
    }
}
