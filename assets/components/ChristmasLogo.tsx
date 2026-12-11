import { useId } from 'react';

/**
 * Le décor de Noël du logo, dans le repère du logotype (icons.tsx) : le trait devient un
 * sucre d'orge noué d'un ruban vert, deux paquets se posent au pied du T, et le k porte un
 * bonnet piqué de houx. Il déborde du logo sans rien pousser.
 *
 * Ce qui n'est que décor porte data-decor, et le corps du sucre d'orge, qui a la forme du
 * trait, data-decor-trait : effacer l'un et rendre l'encre à l'autre redonne le logo de
 * l'année. Les opacités font partie du dessin, comme ses tracés.
 */

/** Le crochet du sucre d'orge, de la largeur du trait, qui monte au-dessus du logo. */
const HOOK = 'M125.65 -300V-1060A215 215 0 0 1 555.65 -1060V-1030';
const HOOK_WIDTH = 251.3;

const STRIPES =
    'M326.7 60.4L-75.4 301.6L-75.4 226.6L326.7 -14.6ZM326.7 -114.6L-75.4 126.6L-75.4 51.6L326.7 -189.6ZM326.7 -289.6L-75.4 -48.4L-75.4 -123.4L326.7 -364.6ZM326.7 -464.6L-75.4 -223.4L-75.4 -298.4L326.7 -539.6ZM326.7 -639.6L-75.4 -398.4L-75.4 -473.4L326.7 -714.6ZM326.7 -814.6L-75.4 -573.4L-75.4 -648.4L326.7 -889.6ZM326.7 -989.6L-75.4 -748.4L-75.4 -823.4L326.7 -1064.6ZM326.7 -1164.6L-75.4 -923.4L-75.4 -998.4L326.7 -1239.6ZM409.8 -1159.8L-51.4 -1244.2L-1.9 -1300.5L459.4 -1216.1ZM460.7 -1078.2L205.6 -1471.6L280.5 -1474.2L535.7 -1080.8ZM436.3 -985.1L547.3 -1440.7L600.7 -1388.0L489.6 -932.4ZM354.6 -939.4L756.7 -1180.6L756.7 -1105.6L354.6 -864.4Z';

/** Le bord de la fourrure du bonnet, festonné. */
const FUR =
    'M70 330C70 290 110 272 160 270C300 262 700 262 840 270C890 272 930 290 930 330C944 360 936 396 910 410C896 436 856 440 840 420C822 446 780 446 764 422C746 448 704 448 688 424C670 450 628 450 612 426C594 452 552 452 536 428C518 454 476 454 460 430C442 456 400 456 384 432C366 458 324 458 308 434C290 460 248 460 232 436C214 462 172 460 156 434C140 456 100 452 90 420C62 404 56 360 70 330Z';

/** Les trois baies du houx, chacune avec son reflet. */
const BERRIES = [
    { x: -6, y: -26 },
    { x: 26, y: -4 },
    { x: -14, y: 14 },
];

const HOLLY_LEAF =
    'M0 0C30 -30 70 -44 120 -40C112 -30 118 -18 130 -12C110 -2 100 14 104 28C88 22 70 26 62 40C52 26 34 22 20 26C24 12 16 2 0 0Z';

/** Le sucre d'orge et son ruban, à la place du trait de l'année. */
export function CandyCane({ trait }: { trait: string }) {
    const stripesId = useId();

    return (
        <>
            {/* Le blanc d'un masque ne se voit pas : il dit seulement où passent les rayures. */}
            <mask id={stripesId} maskUnits="userSpaceOnUse" x="-5000" y="-5000" width="15000" height="15000">
                <path d={trait} fill="white" />
                <path d={HOOK} fill="none" stroke="white" strokeWidth={HOOK_WIDTH} strokeLinecap="round" />
            </mask>
            <g data-decor>
                <path d={trait} className="fill-xmas-edge stroke-xmas-edge" strokeWidth={36} strokeLinejoin="round" />
                <path d={HOOK} fill="none" className="stroke-xmas-edge" strokeWidth={287.3} strokeLinecap="round" />
            </g>
            <path d={trait} className="fill-xmas-fur" data-decor-trait />
            <g data-decor>
                <path d={HOOK} fill="none" className="stroke-xmas-fur" strokeWidth={HOOK_WIDTH} strokeLinecap="round" />
                <g mask={`url(#${stripesId})`}>
                    <path d={STRIPES} className="fill-xmas-red" />
                    <path
                        d="M65.34 115.22V-1060A275.31 275.31 0 0 1 615.96 -1060"
                        fill="none"
                        className="stroke-xmas-shine"
                        strokeOpacity={0.5}
                        strokeWidth={25.1}
                        strokeLinecap="round"
                    />
                </g>
                <Ribbon />
            </g>
        </>
    );
}

/** Le ruban noué sur le sucre d'orge : la bande, ses deux pans, ses deux boucles et le nœud. */
function Ribbon() {
    return (
        <>
            <path d="M-10 -600Q125.65 -574 261.3 -600L261.3 -534Q125.65 -508 -10 -534Z" className="fill-xmas-green" />
            <path
                d="M-10 -600Q12 -592 24 -588L24 -522Q12 -526 -10 -534ZM261.3 -600Q239.3 -592 227.3 -588L227.3 -522Q239.3 -526 261.3 -534Z"
                className="fill-xmas-green-shade"
                fillOpacity={0.55}
            />
            <path
                d="M20 -580Q125.65 -558 231.3 -580"
                fill="none"
                className="stroke-xmas-shine"
                strokeOpacity={0.3}
                strokeWidth={10}
                strokeLinecap="round"
            />
            {/* Les pans se croisent : chacun son tracé, pour que leur croisement reste plein. */}
            <path d="M119.65 -552L65.65 -386L89.65 -402L107.65 -372L149.65 -540Z" className="fill-xmas-green-shade" />
            <path d="M131.65 -552L185.65 -386L161.65 -402L143.65 -372L101.65 -540Z" className="fill-xmas-green-shade" />
            <path
                d="M111.65 -578C69.65 -696 -58.35 -726 -70.35 -652C-78.35 -604 29.65 -588 111.65 -562Z"
                className="fill-xmas-green"
            />
            <path
                d="M97.65 -574C59.65 -660 -24.35 -686 -40.35 -648C-24.35 -626 35.65 -596 97.65 -570Z"
                className="fill-xmas-green-shade"
            />
            <path
                d="M139.65 -578C181.65 -696 309.65 -726 321.65 -652C329.65 -604 221.65 -588 139.65 -562Z"
                className="fill-xmas-green"
            />
            <path
                d="M153.65 -574C191.65 -660 275.65 -686 291.65 -648C275.65 -626 215.65 -596 153.65 -570Z"
                className="fill-xmas-green-shade"
            />
            <rect x="93.65" y="-602" width="64" height="76" rx="24" className="fill-xmas-green" />
            <path
                d="M109.65 -584Q125.65 -592 139.65 -584"
                fill="none"
                className="stroke-xmas-shine"
                strokeOpacity={0.4}
                strokeWidth={10}
                strokeLinecap="round"
            />
        </>
    );
}

/** Le bonnet sur le k, penché vers sa branche : la fourrure sur la hampe, le pompon au bout. */
export function ChristmasHat() {
    const furId = useId();
    const pompomId = useId();

    return (
        <g data-decor transform="translate(4705 -625) rotate(18) scale(0.66) translate(-500 -360)">
            <clipPath id={furId}>
                <path d={FUR} />
            </clipPath>
            <clipPath id={pompomId}>
                <circle cx="1036" cy="547" r="80" />
            </clipPath>
            <g transform="translate(0 290) scale(1 1.18) translate(0 -290)">
                <path
                    d="M110 290C130 130 270 10 470 0C660 -8 830 70 930 200C990 280 1040 370 1060 470L1000 480C985 400 950 320 890 262C860 275 830 285 800 290Z"
                    className="fill-xmas-red"
                />
                <path
                    d="M1060 470L1000 480C985 400 950 320 890 262C860 275 830 285 800 290L740 290C780 230 840 190 900 170C980 240 1040 360 1060 470Z"
                    className="fill-xmas-red-shade"
                />
                <path
                    d="M200 250C230 150 320 70 440 40"
                    fill="none"
                    className="stroke-xmas-shine"
                    strokeOpacity={0.35}
                    strokeWidth={26}
                    strokeLinecap="round"
                />
            </g>
            <path d={FUR} className="fill-xmas-fur" />
            <path
                d="M40 390C300 410 700 410 960 390V480H40Z"
                clipPath={`url(#${furId})`}
                className="fill-xmas-fur-shade"
            />
            <circle cx="1036" cy="547" r="80" className="fill-xmas-fur" />
            <g clipPath={`url(#${pompomId})`}>
                <circle cx="1058" cy="575" r="80" className="fill-xmas-fur-shade" />
                <circle cx="1030" cy="541" r="70" className="fill-xmas-fur" />
            </g>
            <g transform="translate(690 330) scale(1.7)">
                {['rotate(-20)', 'rotate(200) scale(.9)'].map((leaf) => (
                    <g key={leaf} transform={leaf}>
                        <path d={HOLLY_LEAF} className="fill-xmas-green" />
                        <path
                            d="M6 -2C40 -18 80 -24 118 -46"
                            fill="none"
                            className="stroke-xmas-green-shade"
                            strokeWidth={8}
                            strokeLinecap="round"
                        />
                    </g>
                ))}
                {BERRIES.map(({ x, y }) => (
                    <g key={`${String(x)} ${String(y)}`}>
                        <circle cx={x} cy={y} r="26" className="fill-xmas-red" />
                        <circle cx={x - 8} cy={y - 9} r="7" className="fill-xmas-shine" fillOpacity={0.7} />
                    </g>
                ))}
            </g>
        </g>
    );
}

/** Les paquets au pied du T : le petit dans le creux du y sans le toucher, le grand qui dépasse de la hampe. */
export function ChristmasGifts() {
    return (
        <g data-decor>
            <g transform="translate(2585 215)">
                <Gift
                    body="fill-xmas-red"
                    shade="fill-xmas-red-shade"
                    ribbon="fill-xmas-green"
                    ribbonShade="fill-xmas-green-shade"
                />
            </g>
            <g transform="translate(2380 235) scale(0.76)">
                <Gift
                    body="fill-xmas-fur"
                    shade="fill-xmas-fur-shade"
                    ribbon="fill-xmas-red"
                    ribbonShade="fill-xmas-red-shade"
                />
            </g>
        </g>
    );
}

interface GiftColors {
    readonly body: string;
    readonly shade: string;
    readonly ribbon: string;
    readonly ribbonShade: string;
}

/** Un paquet, le milieu de son pied à l'origine : 380 de large, 400 de haut, le nœud par-dessus. */
function Gift({ body, shade, ribbon, ribbonShade }: GiftColors) {
    return (
        <>
            <rect x="-167" y="-304" width="334" height="304" className={body} />
            <rect x="87" y="-304" width="80" height="304" className={shade} />
            <rect x="-167" y="-304" width="334" height="28" className={shade} />
            <rect x="-34" y="-304" width="68" height="304" className={ribbon} />
            <rect x="7" y="-304" width="27" height="304" className={ribbonShade} />
            <rect x="-190" y="-400" width="380" height="96" className={body} />
            <rect x="106" y="-400" width="84" height="96" className={shade} />
            <rect x="-34" y="-400" width="68" height="96" className={ribbon} />
            <ellipse cx="-72" cy="-438" rx="76" ry="46" transform="rotate(-28 -72 -438)" className={ribbon} />
            <ellipse cx="72" cy="-438" rx="76" ry="46" transform="rotate(28 72 -438)" className={ribbon} />
            <ellipse cx="-61" cy="-434" rx="34" ry="18" transform="rotate(-28 -61 -434)" className={ribbonShade} />
            <ellipse cx="61" cy="-434" rx="34" ry="18" transform="rotate(28 61 -434)" className={ribbonShade} />
            <circle cx="0" cy="-404" r="28" className={ribbon} />
            <path
                d="M-160 -369H-57"
                fill="none"
                className="stroke-xmas-shine"
                strokeOpacity={0.6}
                strokeWidth={21}
                strokeLinecap="round"
            />
        </>
    );
}
