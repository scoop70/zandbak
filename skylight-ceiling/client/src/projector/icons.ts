// Vliegtuigsilhouetten als Path2D in een eenheidssysteem: neus naar boven (y = -0.5), staart y = +0.5.
// Wordt per frame geschaald/geroteerd; Path2D wordt één keer opgebouwd.

type Pt = [number, number];

function mirrored(half: Pt[]): Path2D {
  const p = new Path2D();
  const pts = [...half, ...half.slice().reverse().map(([x, y]) => [-x, y] as Pt)];
  p.moveTo(pts[0][0], pts[0][1]);
  for (const [x, y] of pts.slice(1)) p.lineTo(x, y);
  p.closePath();
  return p;
}

// Verkeersvliegtuig met pijlvleugels
const JET: Pt[] = [
  [0, -0.5], [0.03, -0.46], [0.045, -0.38], [0.05, -0.12],
  [0.2, -0.02], [0.2, -0.06], [0.235, -0.06], [0.235, 0.01], // motor
  [0.48, 0.14], [0.48, 0.18], [0.05, 0.07],
  [0.04, 0.33], [0.19, 0.44], [0.19, 0.48], [0.03, 0.45], [0.012, 0.5],
];
// Zware widebody: bredere romp, twee motoren per vleugel
const HEAVY: Pt[] = [
  [0, -0.5], [0.04, -0.46], [0.06, -0.38], [0.065, -0.12],
  [0.16, -0.05], [0.16, -0.09], [0.19, -0.09], [0.19, -0.03],
  [0.31, 0.04], [0.31, 0.0], [0.34, 0.0], [0.34, 0.06],
  [0.5, 0.15], [0.5, 0.19], [0.065, 0.07],
  [0.05, 0.32], [0.21, 0.43], [0.21, 0.47], [0.04, 0.45], [0.015, 0.5],
];
// Licht propvliegtuig met rechte vleugel
const PROP: Pt[] = [
  [0, -0.5], [0.045, -0.47], [0.06, -0.38], [0.06, -0.2],
  [0.5, -0.2], [0.5, -0.07], [0.06, -0.07],
  [0.035, 0.32], [0.2, 0.34], [0.2, 0.44], [0.03, 0.44], [0.015, 0.5],
];
// Helikopter-romp (rotor wordt apart getekend)
const HELI: Pt[] = [
  [0, -0.32], [0.1, -0.28], [0.13, -0.12], [0.1, 0.05], [0.03, 0.12],
  [0.025, 0.42], [0.12, 0.44], [0.12, 0.49], [0, 0.5],
];

export const ICONS = {
  jet: mirrored(JET),
  heavy: mirrored(HEAVY),
  prop: mirrored(PROP),
  heli: mirrored(HELI),
};

export type IconKind = keyof typeof ICONS;

const HEAVY_TYPES = /^(A3[3-8]|A35|A34|A30|A31|B74|B76|B77|B78|MD11|DC10|C17|A400|A3ST|A337|IL76|B52)/;
const PROP_TYPES = /^(C1[5-9]|C2|P28|PA|J3|SR2|DA[2-6]|DV20|BE|PC|TBM|RV|AT[4-7]|DH8|F50|SF34|JS|D328|C208|GLID|ULAC)/;
const HELI_TYPES = /^(EC|AS3|AS5|AS6|A1[0-8]|B06|B407|B429|R22|R44|R66|S76|S92|H60|NH90|CH47|H1|H2)/;

/** Kies icoon + relatieve grootte uit ADS-B-categorie en/of typecode. */
export function iconFor(category: string | null, typeCode: string | null): { kind: IconKind; size: number } {
  const tc = (typeCode ?? '').toUpperCase();
  if (category === 'A7' || HELI_TYPES.test(tc)) return { kind: 'heli', size: 0.85 };
  if (category === 'A5' || HEAVY_TYPES.test(tc)) return { kind: 'heavy', size: 1.35 };
  if (category === 'A1' || category === 'B1' || category === 'B4' || PROP_TYPES.test(tc)) {
    const turboprop = /^(AT[4-7]|DH8|F50|SF34|JS|D328)/.test(tc);
    return { kind: 'prop', size: turboprop ? 0.95 : 0.7 };
  }
  if (category === 'A2') return { kind: 'jet', size: 0.8 };
  if (category === 'A4') return { kind: 'jet', size: 1.1 };
  return { kind: 'jet', size: 1 };
}
