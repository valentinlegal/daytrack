<?php

namespace App\Day;

/**
 * Un jour en toutes lettres, comme l'écran le nomme : « mardi 24 novembre », « mardi 1er
 * décembre », et « jeudi 31 décembre 2026 » vu d'une autre année.
 */
final class SpelledDay
{
    private const array WEEKDAYS = [1 => 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
    private const array MONTHS = [1 => 'janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

    /** @param ?\DateTimeImmutable $today d'une autre année que lui, le jour la dit */
    public static function of(\DateTimeImmutable $date, ?\DateTimeImmutable $today = null): string
    {
        $day = (int) $date->format('j');
        $year = null === $today || $date->format('Y') === $today->format('Y') ? '' : ' '.$date->format('Y');

        return \sprintf('%s %s %s%s', self::weekday((int) $date->format('N')), 1 === $day ? '1er' : (string) $day, self::MONTHS[(int) $date->format('n')], $year);
    }

    /** Le nom d'un jour de la semaine, de 1 pour lundi à 7 pour dimanche. */
    public static function weekday(int $isoDay): string
    {
        return self::WEEKDAYS[$isoDay] ?? '';
    }
}
