/*
  The home hero's contour texture (DESIGN.md, Hero), after the approved
  mockup's mockups/12-rhythm-hybrid/texture.mjs: 64 wavy lines across a
  1600 x 1000 field, lifted by three soft bumps. Generated at build time and
  inlined as SVG path data (no request, no colour: the lines are drawn in
  currentColor). Integer coordinates, relative steps of 32 units, so the
  markup stays under 20KB.
*/
const W = 1600;
const H = 1000;
const N = 64;
const STEP = 32;
const BUMPS = [
  { x: 1180, s: 260, a: -150 },
  { x: 420, s: 340, a: 90 },
  { x: 860, s: 180, a: -60 },
];

export const TEXTURE_VIEWBOX = `0 0 ${W} ${H}`;

export function contourPaths(): string[] {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const paths: string[] = [];
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const base = -80 + t * (H + 160);
    const ph = rnd() * 6.28;
    let d = '';
    let prev = 0;
    for (let x = -20; x <= W + 20; x += STEP) {
      let y = base + 14 * Math.sin(x / 210 + ph * 0.25 + t * 3) + 6 * Math.sin(x / 67 + t * 9);
      for (const b of BUMPS) y += b.a * Math.exp(-((x - b.x) ** 2) / (2 * b.s ** 2)) * Math.sin(t * Math.PI);
      const yi = Math.round(y);
      const dy = yi - prev;
      d += d ? `l${STEP}${dy < 0 ? dy : ` ${dy}`}` : `M${x} ${yi}`;
      prev = yi;
    }
    paths.push(d);
  }
  return paths;
}
