/**
 * Stellarsue brand geometry.
 *
 * Two shapes. The star: four straight strokes through one centre, 45° apart,
 * eight equal arms with flat ends cut on one circle. The wordmark (G2): drawn
 * centre-lines with a constant stroke, and the star as the dot on its i. Lifted
 * out on its own, that star is the icon. Units are the 100×100 star grid unless
 * stated otherwise; do not tweak these numbers by eye, they are the spec.
 *
 * After changing anything here, run `pnpm generate:brand` (scripts/brand/README.md):
 * the icons, favicons, OG image, README logos, the mobile wordmark and the CLI
 * login page are all generated from this file.
 */

const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ---------- star: arms on the R 50 circle, centre (50, 50) ----------
/** Standalone stroke: lighter than the wordmark's 16, because eight arms pile ink at the centre. */
export const STAR_STROKE = 11;
/** Large surface graphics (bleed, rows) use a thinner stroke. */
export const STAR_GRAPHIC_STROKE = 9;
/** Arm angles in degrees, clockwise from 12 o'clock. */
export const STAR_ARM_ANGLES = [-90, -45, 0, 45, 90, 135, 180, 225] as const;

/**
 * One arm pointing right, from `r0` out to the circle, stroke `t`. Rotate it by
 * an entry of STAR_ARM_ANGLES about (50, 50). Its bounding box starts at the
 * centre, so `transform-origin: 0% 50%` with `transform-box: fill-box` grows it
 * out of the centre.
 */
export function starArmPath(t: number, r0 = 0): string {
  const h = t / 2;
  const x1 = 50 + Math.sqrt(50 * 50 - h * h);
  return `M${r3(50 + r0)} ${r3(50 - h)}H${r3(x1)}A50 50 0 0 1 ${r3(x1)} ${r3(50 + h)}H${r3(50 + r0)}Z`;
}

/**
 * The whole star as one filled path, stroke `t` in grid units. `cx`/`cy`/`R`
 * place it elsewhere at radius R; the stroke scales with it.
 */
export function starPath(t = STAR_STROKE, cx = 50, cy = 50, R = 50): string {
  const k = R / 50;
  const h = (t / 2) * k;
  const along = Math.sqrt(R * R - h * h);
  const pt = (a: number, x: number, y: number) => {
    const c = Math.cos((a * Math.PI) / 180);
    const s = Math.sin((a * Math.PI) / 180);
    return `${r3(cx + x * c - y * s)} ${r3(cy + x * s + y * c)}`;
  };
  return STAR_ARM_ANGLES.map(
    (a) => `M${pt(a, 0, -h)}L${pt(a, along, -h)}A${r3(R)} ${r3(R)} 0 0 1 ${pt(a, along, h)}L${pt(a, 0, h)}Z`,
  ).join("");
}

// ---------- icon: the star on a rounded tile ----------
export const ICON_TILE_RADIUS = 22.5;
/** At 24px and below the star grows and thickens so every arm keeps two pixels. */
export const ICON_SMALL_MAX_PX = 24;

/** The soft blue used by the Stellarsue mark across light and dark surfaces. */
export const STELLARSUE_BLUE = "#8ecbff";

export interface IconStar {
  /** The star's share of the tile width. */
  scale: number;
  /** Stroke in the star's own grid. */
  stroke: number;
}

/** The star inside a tile (`square`) or avatar disc (`circle`) at a rendered size. */
export function iconStar(sizePx: number | undefined, shape: "square" | "circle" = "square"): IconStar {
  const small = sizePx == null || sizePx <= ICON_SMALL_MAX_PX;
  if (shape === "circle") return small ? { scale: 0.64, stroke: 16 } : { scale: 0.56, stroke: 10 };
  return small ? { scale: 0.7, stroke: 16 } : { scale: 0.6, stroke: 10 };
}

/** Centres a star of the given scale on the 100×100 tile. */
export function iconStarTransform(scale: number): string {
  const off = r3(50 - 50 * scale);
  return `translate(${off} ${off}) scale(${scale})`;
}

// ---------- wordmark: monoline Stellarsue with a star lead ----------
export const WORDMARK_STROKE = 16;
export const WORDMARK_STAR = { r: 30, cx: 42, cy: 38, stroke: 11 } as const;

export interface WordmarkLetter {
  /** Centre-line, stroked at WORDMARK_STROKE. */
  d: string;
  /** Filled star path (the i only). */
  star?: string;
}

function buildWordmark() {
  const X = 76;
  const gap = 10;
  const glyphs: Record<string, [number, (x: number) => string]> = {
    S: [62, (x) => `M${r3(x + 56)} -12C${r3(x + 42)} -22 ${r3(x + 14)} -22 ${r3(x + 8)} -6C${r3(x + 2)} 10 ${r3(x + 14)} 19 ${r3(x + 34)} 24C${r3(x + 52)} 29 ${r3(x + 60)} 40 ${r3(x + 54)} 56C${r3(x + 46)} 78 ${r3(x + 14)} 82 ${r3(x + 4)} 64`],
    s: [58, (x) => `M${r3(x + 54)} 12C${r3(x + 42)} 2 ${r3(x + 14)} 2 ${r3(x + 8)} 18C${r3(x + 2)} 34 ${r3(x + 14)} 39 ${r3(x + 32)} 42C${r3(x + 50)} 45 ${r3(x + 58)} 52 ${r3(x + 52)} 66C${r3(x + 44)} 84 ${r3(x + 14)} 82 ${r3(x + 4)} 68`],
    t: [62, (x) => `M${r3(x + 31)} -24V76M${r3(x + 5)} 10H${r3(x + 57)}`],
    e: [62, (x) => `M${r3(x + 6)} 42H${r3(x + 56)}C${r3(x + 56)} 17 ${r3(x + 40)} 6 ${r3(x + 28)} 6C${r3(x + 12)} 6 ${r3(x + 4)} 20 ${r3(x + 4)} 40C${r3(x + 4)} 62 ${r3(x + 18)} 76 ${r3(x + 38)} 76C${r3(x + 46)} 76 ${r3(x + 53)} 73 ${r3(x + 58)} 67`],
    l: [32, (x) => `M${r3(x + 16)} -30V76`],
    a: [62, (x) => `M${r3(x + 8)} 30C${r3(x + 16)} 8 ${r3(x + 50)} 8 ${r3(x + 58)} 30V76M${r3(x + 58)} 50H${r3(x + 28)}C${r3(x + 10)} 50 ${r3(x + 8)} 76 ${r3(x + 28)} 76C${r3(x + 42)} 76 ${r3(x + 58)} 68 ${r3(x + 58)} 56`],
    r: [58, (x) => `M${r3(x + 10)} 76V8M${r3(x + 10)} 28C${r3(x + 18)} 8 ${r3(x + 42)} 4 ${r3(x + 58)} 20`],
    u: [62, (x) => `M${r3(x + 8)} 8V48C${r3(x + 8)} 66 ${r3(x + 18)} 76 ${r3(x + 30)} 76C${r3(x + 42)} 76 ${r3(x + 58)} 66 ${r3(x + 58)} 48V8`],
  };
  const word = "Stellarsue";
  const letters: WordmarkLetter[] = [];
  let x = 94;
  letters.push({ d: "", star: starPath(WORDMARK_STAR.stroke, WORDMARK_STAR.cx, WORDMARK_STAR.cy, WORDMARK_STAR.r) });
  for (let k = 0; k < word.length; k++) {
    const [w, d] = glyphs[word[k]!]!;
    letters.push({ d: d(x) });
    x += w;
    if (k < word.length - 1) x += gap;
  }
  const top = -38.5;
  return { letters, viewBox: `0 ${r3(top)} ${r3(x)} ${r3(X - top)}` };
}

export const WORDMARK = buildWordmark();
