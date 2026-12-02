/**
 * Ce que jsdom ne fait pas, et dont la grille et Radix se servent : il ne dessine ni ne
 * mesure rien. À importer, pour cet effet seul, par un test monté dans jsdom.
 */
if (typeof globalThis.requestAnimationFrame !== 'function') {
    globalThis.requestAnimationFrame = (callback) =>
        setTimeout(() => {
            callback(0);
        }, 16) as unknown as number;
    globalThis.cancelAnimationFrame = (id) => {
        clearTimeout(id);
    };
}
const drawable = Element.prototype as Partial<Pick<Element, 'scrollIntoView'>>;
drawable.scrollIntoView ??= () => undefined;
(globalThis as Partial<Pick<typeof globalThis, 'ResizeObserver'>>).ResizeObserver ??= class {
    observe(): void {
        // Rien ne change de taille.
    }
    unobserve(): void {
        // Rien n'est observé.
    }
    disconnect(): void {
        // Rien n'est observé.
    }
};
