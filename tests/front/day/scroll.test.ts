import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { emptyHint, OTHER_DAY_TOP, openingTop } from '../../../assets/day/scroll';
import * as Quarter from '../../../assets/grid/quarter';

/** Ce que montre la grille sous la barre, en minutes : 1440 × 900, 1280 × 800, 1024 × 720. */
const VISIBLE = [(900 - 64 - 12) * (15 / 28), (800 - 64 - 12) * (15 / 28), (720 - 64 - 12) * (15 / 28)];

describe('openingTop', () => {
    it('un autre jour s’ouvre sur 08:00', () => {
        expect(openingTop(null, VISIBLE[0] ?? 0)).toBe(OTHER_DAY_TOP);
    });

    it.each([
        // Les états de l'écran, à 1440 × 900. À 17:40, commencer à 11:00 ne laisserait que
        // 41 minutes après « maintenant ».
        ['15:20', '09:00'],
        ['17:40', '12:00'],
        ['17:50', '12:00'],
        ['08:40', '07:00'],
        ['06:10', '07:00'],
        // Passé 20:00, la grille est déjà tout en bas : le navigateur l'y arrête.
        ['23:30', '18:00'],
    ])('aujourd’hui à %s, la grille commence à %s', (now, top) => {
        expect(openingTop(Quarter.parse(now), VISIBLE[0] ?? 0)).toBe(Quarter.parse(top));
    });

    it('garde au moins une heure visible après « maintenant », sur une heure pleine, sans le cacher', () => {
        fc.assert(
            fc.property(
                fc.integer({ min: Quarter.FIRST, max: Quarter.DAY_END - 61 }),
                fc.constantFrom(...VISIBLE),
                (now, visible) => {
                    const top = openingTop(now, visible);

                    expect(top % 60).toBe(0);
                    expect(top).toBeGreaterThanOrEqual(Quarter.FIRST);
                    expect(top).toBeLessThanOrEqual(now);
                    expect(top + visible).toBeGreaterThanOrEqual(Math.min(now + 60, Quarter.DAY_END));
                },
            ),
        );
    });
});

describe('emptyHint', () => {
    // Le haut de la vue, en minutes : la marge de 12 px au-dessus de l'heure posée en haut,
    // en quarts d'heure de 28 px.
    const margin = 12 * (15 / 28);
    it.each([
        // Un jour ouvert sur 08:00 : le premier quart d'heure entier, puis une ligne d'air.
        ['ouverte sur 08:00', '08:15', 480 - margin, null],
        ['ouverte sur 07:00', '07:15', 420 - margin, null],
        // 18:20 à 1440 × 900 : la grille s'ouvre sur 12:00, loin de la ligne « maintenant ».
        ['ouverte sur 12:00 à 18:20', '12:15', 720 - margin, '18:20'],
        // La ligne « maintenant » sous le message ou sur son bord ne le touche pas.
        ['maintenant plus bas', '07:15', 420 - margin, '08:40'],
        ['maintenant sur son bord haut', '07:15', 420 - margin, '07:15'],
        // Elle passe dedans : il descend au quart d'heure qui la suit.
        ['maintenant dans sa première ligne', '07:30', 420 - margin, '07:20'],
        ['maintenant entre ses deux lignes', '07:30', 420 - margin, '07:30'],
        ['maintenant dans sa seconde ligne', '07:45', 420 - margin, '07:40'],
        // Ses deux lignes tiennent dans la grille.
        ['ouverte sur 19:45', '19:30', 1185 - margin, null],
        ['tout en bas, maintenant dedans', '19:30', 1155 - margin, '19:50'],
    ])('un jour ouvert, %s : le message commence à %s', (_, start, viewTop, now) => {
        expect(emptyHint(viewTop, now === null ? null : Quarter.parse(now), false, false).start).toBe(
            Quarter.parse(start),
        );
    });

    it.each([
        ['un jour ouvert', '08:15', '08:45', false, false],
        ['un jour fermé', '08:15', '09:15', true, false],
        ['un jour fermé où vos récurrences ne se posent pas', '08:15', '09:30', true, true],
    ])('%s : le message prend de %s à %s', (_, start, end, closed, held) => {
        // Given la grille ouverte sur 08:00, un autre jour qu'aujourd'hui
        // When le message s'y place
        const hint = emptyHint(480 - margin, null, closed, held);

        // Then il prend toutes ses lignes
        expect(hint).toEqual({ start: Quarter.parse(start), end: Quarter.parse(end) });
    });

    it('sur un jour fermé où vos récurrences ne se posent pas, descend sous « maintenant » qui passerait sur sa dernière rangée', () => {
        // Given aujourd'hui, mis à 0h00, la grille ouverte sur 07:00 à 08:20 : de 07:15, le message irait jusqu'à 08:30
        const now = Quarter.parse('08:20');

        // When le message s'y place
        const hint = emptyHint(420 - margin, now, true, true);

        // Then il commence au quart d'heure qui suit « maintenant »
        expect(hint).toEqual({ start: Quarter.parse('08:30'), end: Quarter.parse('09:45') });
    });

    it('tient toujours entier dans la grille, sur un quart d’heure', () => {
        fc.assert(
            fc.property(
                fc.double({ min: Quarter.FIRST - 8, max: Quarter.DAY_END, noNaN: true }),
                fc.option(fc.integer({ min: 0, max: 1439 })),
                fc.boolean(),
                fc.boolean(),
                (viewTop, now, closed, held) => {
                    const { start, end } = emptyHint(viewTop, now, closed, held);

                    expect(Quarter.isQuarter(start)).toBe(true);
                    expect(start).toBeGreaterThanOrEqual(Quarter.FIRST);
                    expect(end).toBeLessThanOrEqual(Quarter.DAY_END);
                },
            ),
        );
    });

    it('n’est jamais traversé par « maintenant », sauf tout en bas', () => {
        fc.assert(
            fc.property(
                fc.double({ min: Quarter.FIRST - 8, max: Quarter.DAY_END, noNaN: true }),
                fc.integer({ min: 0, max: 1439 }),
                fc.boolean(),
                fc.boolean(),
                (viewTop, now, closed, held) => {
                    const { start, end } = emptyHint(viewTop, now, closed, held);
                    fc.pre(end < Quarter.DAY_END);

                    expect(now > start && now < end).toBe(false);
                },
            ),
        );
    });
});
