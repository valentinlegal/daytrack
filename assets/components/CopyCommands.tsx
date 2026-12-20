import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';

import { Button } from './Button';
import { CheckIcon, CopyIcon } from './icons';
import { Popover } from './Popover';
import { tokenPixels } from './tokenPixels';

/** Combien de temps « copié » reste affiché après la dernière copie. */
const COPIED_DURATION = 2000;
const LAYER = 'col-start-1 row-start-1 inline-flex items-center justify-center gap-2';

/** La dernière copie, et ce qu'en a dit le navigateur ; null avant, ou une fois « copié » effacé. */
type Copy = { readonly state: 'copied' | 'refused'; readonly text: string } | null;

/** Ce que le bouton copie, dit à l'écran : son libellé, sa confirmation, et le refus du navigateur. */
export interface CopyWording {
    readonly copy: string;
    readonly copied: string;
    readonly refused: string;
}

export const COMMANDS: CopyWording = {
    copy: 'Copier les commandes',
    copied: 'Commandes copiées',
    refused: 'Copie impossible\u{a0}: sélectionnez les commandes à la main.',
};

/** Des lignes à écrire dans un fichier, et non des commandes à lancer. */
export const LINES: CopyWording = {
    copy: 'Copier les lignes',
    copied: 'Lignes copiées',
    refused: 'Copie impossible\u{a0}: sélectionnez les lignes à la main.',
};

/**
 * Copier un texte : « copié » s'efface tout seul, deux secondes après la dernière copie.
 * Recopier pendant qu'il s'affiche, le même texte ou un autre, relance les deux secondes.
 * La minuterie se relance dans la copie elle-même : un effet ne repartirait pas pour le
 * même texte, et l'ancienne minuterie pourrait s'éteindre entre la copie et sa relance.
 */
export function useCopy(): { copy: Copy; run: (text: string) => void; reset: () => void } {
    const [copy, setCopy] = useState<Copy>(null);
    const timerRef = useRef<number | undefined>(undefined);

    useEffect(() => {
        const timers = timerRef;

        return () => {
            window.clearTimeout(timers.current);
        };
    }, []);

    return {
        copy,
        run: (text) => {
            void copyToClipboard(text).then((state) => {
                window.clearTimeout(timerRef.current);
                setCopy({ state, text });
                if (state === 'copied') {
                    timerRef.current = window.setTimeout(() => {
                        setCopy(null);
                    }, COPIED_DURATION);
                }
            });
        },
        reset: () => {
            window.clearTimeout(timerRef.current);
            setCopy(null);
        },
    };
}

/**
 * Le bouton qui copie, et sa confirmation à la même place, deux secondes : les deux contenus
 * s'y superposent, chacun centré, pour qu'il ne bouge pas sous le pointeur et que la coche
 * reste contre son texte.
 */
export function CopyButton({
    primary = false,
    copied,
    wording,
    onCopy,
}: {
    primary?: boolean;
    copied: boolean;
    wording: CopyWording;
    onCopy: () => void;
}) {
    return (
        <Button size="sm" variant={primary ? 'primary' : 'secondary'} onClick={onCopy}>
            <span className="grid">
                <span className={`${LAYER} ${copied ? 'invisible' : ''}`}>
                    <CopyIcon />
                    {wording.copy}
                </span>
                <span className={`${LAYER} ${copied ? '' : 'invisible'}`}>
                    <CheckIcon onPrimary={primary} />
                    {wording.copied}
                </span>
            </span>
        </Button>
    );
}

/**
 * Ce que dit la copie : une seule région, là dès l'ouverture, c'est ce qui se dit quand
 * elle change. Le refus s'y lit aussi à l'écran ; la confirmation, au lecteur d'écran.
 */
export function CopyStatus({ copy, wording }: { copy: Copy; wording: Pick<CopyWording, 'copied' | 'refused'> }) {
    return (
        <p role="status" aria-live="polite" className={copy?.state === 'refused' ? 'text-sm text-inc' : 'sr-only'}>
            {copy === null ? '' : wording[copy.state]}
        </p>
    );
}

/**
 * La fenêtre des commandes à lancer sur la machine qui héberge DayTrack : ce qui les
 * explique, les commandes, à sélectionner aussi à la main, puis ce qui vient après.
 * « Plus tard » ferme ; « Copier les commandes » copie sans fermer.
 */
export function CopyCommandsWindow({
    open,
    anchor,
    side,
    align,
    overRecap = false,
    title,
    commands,
    wording = COMMANDS,
    wrap = false,
    intro,
    children,
    onClose,
}: {
    open: boolean;
    anchor: RefObject<HTMLButtonElement | null>;
    side: 'top' | 'bottom';
    align: 'start' | 'end';
    overRecap?: boolean;
    title: string;
    commands: string;
    wording?: CopyWording;
    /** Les commandes vont à la ligne n'importe où : une adresse ne tient pas sur une ligne. */
    wrap?: boolean;
    intro: ReactNode;
    children?: ReactNode;
    onClose: () => void;
}) {
    const { copy, run, reset } = useCopy();
    const laterRef = useRef<HTMLButtonElement>(null);

    const close = () => {
        reset();
        onClose();
    };

    return (
        <Popover
            open={open}
            anchor={anchor}
            side={side}
            align={align}
            overRecap={overRecap}
            sideOffset={tokenPixels('--s-2')}
            width="pop-md"
            title={title}
            onCancel={close}
            onOutside={close}
            initialFocus={laterRef}
            returnFocus={() => anchor.current?.focus()}
            footerEnd={
                <>
                    <Button ref={laterRef} size="sm" onClick={close}>
                        Plus tard
                    </Button>
                    <CopyButton
                        primary
                        copied={copy?.state === 'copied'}
                        wording={wording}
                        onCopy={() => {
                            run(commands);
                        }}
                    />
                </>
            }
        >
            {intro}
            <pre
                className={`rounded-2 border border-line bg-bg-sel p-3 font-mono text-sm text-ink select-all ${
                    wrap ? 'break-all whitespace-pre-wrap' : 'whitespace-pre'
                }`}
            >
                {commands}
            </pre>
            <CopyStatus copy={copy} wording={wording} />
            {children}
        </Popover>
    );
}

/** Un navigateur peut refuser, et ne propose rien hors HTTPS : le texte reste là, à sélectionner. */
async function copyToClipboard(text: string): Promise<'copied' | 'refused'> {
    try {
        await navigator.clipboard.writeText(text);

        return 'copied';
    } catch {
        return 'refused';
    }
}
