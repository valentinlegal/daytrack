import { Component, type ReactNode } from 'react';

import { Button } from './components/Button';

/**
 * L'écran qui s'arrête sur une erreur du navigateur : à la place d'une page blanche, la
 * page d'erreur de DayTrack, celle que rend le serveur (assets/styles/error.css). Le
 * lecteur d'écran la lit dès qu'elle paraît. Le message de l'erreur ne s'y écrit pas :
 * React le donne déjà à la console.
 *
 * Seule une erreur du rendu l'affiche, comme toute limite d'erreur de React : celle d'un
 * clic ou d'une réponse du serveur se dit là où elle arrive.
 */
export class ScreenErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
    override state = { failed: false };

    static getDerivedStateFromError(): { failed: boolean } {
        return { failed: true };
    }

    override componentDidCatch(): void {
        document.title = "DayTrack, erreur d'affichage";
    }

    override render(): ReactNode {
        return this.state.failed ? <ScreenError /> : this.props.children;
    }
}

function ScreenError() {
    return (
        <main className="error-page">
            <section className="error-column" aria-labelledby="error-title">
                <SquareLogo />
                <div className="error-message" role="alert">
                    <h1 id="error-title" className="error-title">
                        {"Erreur d'affichage"}
                    </h1>
                    <p className="error-lead">
                        {"L'écran de DayTrack s'est arrêté sur une erreur. Rechargez la page pour reprendre."}
                    </p>
                    <div className="error-actions">
                        <a className="error-button" href="/">
                            Retour à la journée
                        </a>
                        <Button
                            variant="primary"
                            onClick={() => {
                                window.location.reload();
                            }}
                        >
                            Recharger la page
                        </Button>
                    </div>
                    <div className="error-foot">
                        <p>{"Si l'erreur revient, la console du navigateur en donne la cause."}</p>
                    </div>
                </div>
            </section>
        </main>
    );
}

/** Le logo carré de l'icône de l'onglet, comme sur la page d'erreur du serveur. */
function SquareLogo() {
    return (
        <svg className="error-logo" viewBox="0 0 1000 1000" role="img" aria-label="DayTrack">
            <path
                className="error-logo-frame"
                strokeWidth="60"
                d="M200 30H800A170 170 0 0 1 970 200V800A170 170 0 0 1 800 970H200A170 170 0 0 1 30 800V200A170 170 0 0 1 200 30Z"
            />
            <path
                fill="currentColor"
                d="M200 0H170A0 0 0 0 1 170 0V1000A0 0 0 0 1 170 1000H200A200 200 0 0 1 0 800V200A200 200 0 0 1 200 0Z"
            />
            <path
                fill="currentColor"
                transform="translate(296.2 750) scale(0.7)"
                d="M68 0H240C352 0 419 -11 479 -41C593 -97 660 -219 660 -368C660 -508 602 -624 499 -686C441 -721 353 -739 237 -739H68ZM205 -131V-608H232C319 -608 366 -600 409 -578C479 -542 522 -463 522 -368C522 -279 481 -200 415 -164C374 -141 317 -131 235 -131Z"
            />
        </svg>
    );
}
