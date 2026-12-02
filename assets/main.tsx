import './styles/app.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App, type AppConfig } from './App';
import { readWeekdays } from './grid/day';
import { readJiraStatus } from './jira/jiraStatus';
import { ScreenErrorBoundary } from './ScreenError';
import { followTheme } from './theme';
import { readV1LeftOut } from './v1/v1ImportApi';

followTheme(document.documentElement, window);

const root = document.getElementById('app');

if (root !== null) {
    createRoot(root).render(
        <StrictMode>
            <ScreenErrorBoundary>
                <App config={readConfig(root)} />
            </ScreenErrorBoundary>
        </StrictMode>,
    );
}

/** Ce que le serveur pose sur la racine de l'application (templates/app.html.twig). */
function readConfig(root: HTMLElement): AppConfig {
    const { screen, date, timezone, workingDays, jira, jiraScopes, oldCompose, v1LeftOut } = root.dataset;
    if (date === undefined || timezone === undefined) {
        throw new Error('La page ne dit pas quel jour ouvrir.');
    }

    return {
        screen: screen === 'settings' ? 'settings' : 'day',
        day: {
            date,
            timezone,
            // « 1 2 3 4 5 » ; vide si aucun jour n'est travaillé. Lus comme ceux d'une journée.
            workingDays: readWeekdays((workingDays ?? '').split(' ').filter(Boolean).map(Number)),
        },
        jira: readJiraStatus(jira, jiraScopes),
        oldCompose: oldCompose === 'default' || oldCompose === 'custom' || oldCompose === 'proxy' ? oldCompose : null,
        v1LeftOut: readV1LeftOut(v1LeftOut),
    };
}
