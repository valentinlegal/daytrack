import { fallsOn, type Rhythm, sameRhythm } from '../../../assets/grid/recurrence';

/**
 * Les fois sautées du faux serveur, et leur passage d'une coupée à celle qui la continue, comme
 * src/Recurrence/SkipCarrier.php.
 */

/**
 * Une fois détachée, que rien ne repose ni ne prévoit plus ; retenue (held), c'est une fois que
 * la journée mise à 0h00 a retirée, et qu'un objectif rendu lui rendra (src/Entity/RecurrenceSkip.php).
 */
export interface Skip {
    readonly id: string;
    readonly date: string;
    readonly held: boolean;
    /** La dernière récurrence née avant elle : leurs identifiants se rangent dans l'ordre de leur création. */
    readonly after: string;
}

export function skipKey(id: string, date: string): string {
    return `${id} ${date}`;
}

/** Sautée, détachée ou retenue : déjà là, elle change d'état sans renaître. */
export function setSkip(skips: Map<string, Skip>, id: string, date: string, held: boolean, lastCreated: string): void {
    const key = skipKey(id, date);
    skips.set(key, { id, date, held, after: skips.get(key)?.after ?? lastCreated });
}

interface Definition {
    readonly id: string;
    readonly rhythm: Rhythm;
    readonly firstDay: string;
}

/**
 * Les fois sautées après ce jour, une fois l'une des deux partie et l'autre revenue. À un autre
 * rythme, celles d'avant la coupe restent à l'ancienne.
 *
 * @param left la fin qu'avait celle qui part, ou null si elle n'en avait pas
 */
export function carriedSkips(
    skips: ReadonlyMap<string, Skip>,
    older: Definition,
    newer: Definition,
    newerLeaves: boolean,
    left: string | null,
    after: string,
    lastCreated: string,
): Map<string, Skip> {
    const carried = new Map(skips);
    const [from, to] = newerLeaves ? [newer, older] : [older, newer];
    const since = (skip: Skip) => skip.after >= newer.id;
    const later = [...skips.values()].filter((skip) => skip.date > after);
    for (const own of later.filter((skip) => skip.id === to.id && since(skip))) {
        // Rendue pendant que l'autre était là : elle y tombe, et ne la saute plus.
        if (!skips.has(skipKey(from.id, own.date)) && fallsOn({ ...from, until: left }, own.date)) {
            carried.delete(skipKey(to.id, own.date));
        }
    }
    for (const skip of later.filter(({ id }) => id === from.id)) {
        const own = skips.get(skipKey(to.id, skip.date));
        // Effacée avant la coupe, elle le reste, même retenue depuis pour l'autre.
        const kept = own !== undefined && skip.held && !since(own);
        if ((sameRhythm(newer.rhythm, older.rhythm) || since(skip)) && !kept) {
            setSkip(carried, to.id, skip.date, skip.held, lastCreated);
        }
    }

    return carried;
}
