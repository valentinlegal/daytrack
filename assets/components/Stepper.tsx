import { type ComponentProps, type ComponentPropsWithoutRef, forwardRef, useId } from 'react';

import { Button } from './Button';
import { FIELD_BOX, FIELD_INPUT, FieldError } from './Field';
import { MinusIcon, PlusIcon } from './icons';

export interface StepperProps extends Omit<ComponentProps<'input'>, 'id' | 'className'> {
    label: string;
    /** Le libellé des boutons, pour le lecteur d'écran : « Enlever 15 minutes ». */
    decreaseLabel: string;
    increaseLabel: string;
    onDecrease: () => void;
    onIncrease: () => void;
    error?: string | null;
}

/**
 * Le contrôle pas à pas : −, le champ, +. Les boutons prennent la hauteur du champ, et le
 * champ se tape aussi ; ↓ et ↑ y font comme − et +.
 */
export function Stepper({
    label,
    decreaseLabel,
    increaseLabel,
    onDecrease,
    onIncrease,
    error = null,
    'aria-describedby': describedBy,
    ...props
}: StepperProps) {
    const id = useId();
    const errorId = `${id}-erreur`;
    // Une aide posée à côté (aria-describedby), puis le refus quand il y en a un.
    const description = [describedBy, error === null ? undefined : errorId].filter(Boolean).join(' ') || undefined;

    return (
        <div className="flex flex-col gap-2">
            <label htmlFor={id} className="text-sm font-semibold text-ink-2">
                {label}
            </label>
            <div className="flex gap-2">
                <Button iconOnly className="h-field w-field" aria-label={decreaseLabel} onClick={onDecrease}>
                    <MinusIcon />
                </Button>
                <StepperInput
                    id={id}
                    invalid={error !== null}
                    aria-describedby={description}
                    onDecrease={onDecrease}
                    onIncrease={onIncrease}
                    {...props}
                />
                <Button iconOnly className="h-field w-field" aria-label={increaseLabel} onClick={onIncrease}>
                    <PlusIcon />
                </Button>
            </div>
            {error !== null && <FieldError id={errorId} error={error} />}
        </div>
    );
}

export interface StepperInputProps extends Omit<
    ComponentPropsWithoutRef<'input'>,
    'type' | 'className' | 'aria-invalid'
> {
    onDecrease: () => void;
    onIncrease: () => void;
    /** Refusé : le champ passe en erreur ; son refus se dit à côté, qu'il désigne (aria-describedby). */
    invalid: boolean;
    /** Sous un jour des réglages : en 12 px, sans marge, pour tenir dans sa colonne. */
    small?: boolean;
}

/**
 * Le champ du pas à pas, seul : une durée qui se tape, et que ↓ et ↑ changent d'un pas. Le
 * pas à pas l'encadre de − et + ; sous chaque jour des réglages, il va sans eux.
 */
export const StepperInput = forwardRef<HTMLInputElement, StepperInputProps>(function StepperInput(
    { onDecrease, onIncrease, invalid, small = false, onKeyDown, ...props },
    ref,
) {
    return (
        <input
            ref={ref}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalid || undefined}
            className={`${small ? `h-field ${FIELD_BOX} text-sm` : `${FIELD_INPUT} text-lg`} w-full text-center font-mono font-semibold`}
            onKeyDown={(event) => {
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    (event.key === 'ArrowUp' ? onIncrease : onDecrease)();
                } else {
                    onKeyDown?.(event);
                }
            }}
            {...props}
        />
    );
});
