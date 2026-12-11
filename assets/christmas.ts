import { useEffect } from 'react';

/**
 * Du 15 au 31 décembre, le logo des barres et l'icône de l'onglet se mettent aux couleurs
 * de Noël, puis redeviennent d'eux-mêmes ceux de l'année. Le jour est celui de la
 * journée : le fuseau des réglages, minuit compris.
 */
export function isChristmas(date: string): boolean {
    // « AAAA-MM-JJ » : de « 12-15 » à « 12-31 », rien ne vient après dans l'année.
    return date.slice(5) >= '12-15';
}

/** Les icônes de l'onglet, celles de l'année puis celles de Noël. */
const YEAR_ICONS = { svg: '/favicon.svg', png: '/favicon-32.png' };
const CHRISTMAS_ICONS = { svg: '/favicon-noel.svg', png: '/favicon-noel-32.png' };

/**
 * L'icône de l'onglet de la saison. Le serveur annonce celle de l'année
 * (templates/_head.html.twig) : la page la remplace dès qu'elle sait quel jour on est, et
 * chaque fois que la saison change.
 */
export function useTabIcon(christmas: boolean): void {
    useEffect(() => {
        const icons = christmas ? CHRISTMAS_ICONS : YEAR_ICONS;
        replaceIcon(document.querySelector('link[rel="icon"][type="image/svg+xml"]'), icons.svg);
        replaceIcon(document.querySelector('link[rel="icon"][type="image/png"]'), icons.png);
    }, [christmas]);
}

/**
 * Changer l'adresse recharge l'icône. Elle garde le thème que theme.ts y a mis : une
 * adresse déjà chargée l'a été dans ce thème-là.
 */
function replaceIcon(link: Element | null, path: string): void {
    const [current, theme] = link?.getAttribute('href')?.split('?') ?? [];
    if (link !== null && current !== path) {
        link.setAttribute('href', theme === undefined ? path : `${path}?${theme}`);
    }
}
