/**
 * Pure lenticular pitch math. No I/O, no image library: everything that decides
 * whether a print lines up with its lens lives here so it can be unit tested
 * instead of being tested by consuming a lens sheet.
 *
 * The one rule: never round per lens. A "100 LPI" sheet is really ~99.7 LPI, so
 * a lens is 12.036 px wide at 1200 ppi, not 12. Rounding that to 12 drifts
 * 0.036 px per lens and is 28 px out of register after 780 lenses (61 px after
 * 1,700 on a full sheet). Instead the frame for each column is derived from the
 * column's absolute position with float math, which keeps the error at ±0.5 px
 * everywhere on the sheet.
 */

/** Below this many pixels per frame the job is refused outright. */
export const MIN_PX_PER_FRAME = 2;

/**
 * Below this many pixels per frame, pigment dot gain on the TC-21 bleeds one
 * frame into the next and the effect muddies. Allowed, but warned about.
 */
export const RECOMMENDED_PX_PER_FRAME = 3;

/** Width of one lens in output pixels. Kept as a float on purpose. */
export function pxPerLens(ppi: number, lpi: number): number {
  if (!(ppi > 0) || !(lpi > 0)) {
    throw new RangeError(`ppi and lpi must be positive (got ppi=${ppi}, lpi=${lpi})`);
  }
  return ppi / lpi;
}

/**
 * Which frame output column `x` shows. Uses the column's centre (x + 0.5) so the
 * assignment is symmetric: every lens boundary lands within half a pixel of its
 * true position, no matter how far across the sheet it is.
 */
export function frameIndexForColumn(x: number, lensPx: number, frameCount: number): number {
  if (!Number.isInteger(frameCount) || frameCount < 1) {
    throw new RangeError(`frameCount must be a positive integer (got ${frameCount})`);
  }
  const centre = x + 0.5;
  const phase = (centre % lensPx) / lensPx; // position within the lens, 0..1
  return Math.min(frameCount - 1, Math.floor(phase * frameCount));
}

/** Index of the lens that output column `x` sits under. */
export function lensIndexForColumn(x: number, lensPx: number): number {
  return Math.floor((x + 0.5) / lensPx);
}

export interface FrameBudget {
  pxPerLens: number;
  pxPerFrame: number;
  /** "ok", "warn" (thin but printable) or "error" (refuse to write the file). */
  level: "ok" | "warn" | "error";
  message?: string;
}

/** Checks whether `frameCount` frames fit under one lens at this ppi and pitch. */
export function frameBudget(ppi: number, lpi: number, frameCount: number): FrameBudget {
  const lens = pxPerLens(ppi, lpi);
  const perFrame = lens / frameCount;
  const base = { pxPerLens: lens, pxPerFrame: perFrame };
  if (perFrame < MIN_PX_PER_FRAME) {
    return {
      ...base,
      level: "error",
      message: `${frameCount} frames at ${lpi} LPI leaves ${perFrame.toFixed(2)} px per frame; the minimum is ${MIN_PX_PER_FRAME}.`,
    };
  }
  if (perFrame < RECOMMENDED_PX_PER_FRAME) {
    return {
      ...base,
      level: "warn",
      message: `${frameCount} frames at ${lpi} LPI leaves ${perFrame.toFixed(2)} px per frame; below ${RECOMMENDED_PX_PER_FRAME} px the frames bleed into each other.`,
    };
  }
  return { ...base, level: "ok" };
}

/** Most frames that still get RECOMMENDED_PX_PER_FRAME pixels each. */
export function maxRecommendedFrames(ppi: number, lpi: number): number {
  return Math.max(1, Math.floor(pxPerLens(ppi, lpi) / RECOMMENDED_PX_PER_FRAME + 1e-9));
}

/**
 * Largest width ≤ `widthIn` that holds a whole number of lenses at every pitch
 * given, so the art's edges fall on lens edges. 7.8 in, for example, is 390
 * lenses at 50 LPI and 780 at 100 LPI.
 */
export function snapToWholeLenses(widthIn: number, lpis: readonly number[]): number {
  if (lpis.length === 0) throw new RangeError("at least one lpi is required");
  for (const l of lpis) {
    if (!Number.isInteger(l) || l <= 0) {
      throw new RangeError(`lpi values to snap against must be positive integers (got ${l})`);
    }
  }
  // A width w is whole lenses at pitch L when w * L is an integer. For that to
  // hold at every pitch, w's denominator must divide each L, i.e. divide their
  // gcd. So the widths that work are exactly the multiples of 1 / gcd(lpis).
  const g = lpis.reduce(gcd);
  return Math.floor(widthIn * g + 1e-9) / g;
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

export interface PitchLadderOptions {
  nominalLpi: number;
  /** How far either side of nominal to go, in LPI. Default 1.0. */
  spanLpi?: number;
  /** Step between rungs, in LPI. Default 0.1. */
  stepLpi?: number;
}

/**
 * Candidate pitches for the pitch test, low to high, nominal included. Built
 * from integer step counts so 99.3 comes out as 99.3 and not 99.30000000000001.
 */
export function pitchLadder({ nominalLpi, spanLpi = 1, stepLpi = 0.1 }: PitchLadderOptions): number[] {
  if (!(stepLpi > 0) || !(spanLpi >= 0)) {
    throw new RangeError(`stepLpi must be > 0 and spanLpi >= 0 (got ${stepLpi}, ${spanLpi})`);
  }
  const steps = Math.round(spanLpi / stepLpi);
  const decimals = Math.max(decimalPlaces(stepLpi), decimalPlaces(nominalLpi));
  const out: number[] = [];
  for (let i = -steps; i <= steps; i++) {
    out.push(Number((nominalLpi + i * stepLpi).toFixed(decimals)));
  }
  return out;
}

function decimalPlaces(n: number): number {
  const s = String(n);
  const dot = s.indexOf(".");
  return dot === -1 ? 0 : s.length - dot - 1;
}

/**
 * Distance across the print between two moiré bands when the print is
 * interlaced at `printLpi` but the lens is really `lensLpi`. Infinite when they
 * match. This is what the pitch test reads: a 0.1 LPI mismatch gives a band
 * every 10 in, so rows have to be long for the test to resolve 0.1 LPI.
 */
export function bandSpacingIn(printLpi: number, lensLpi: number): number {
  const beat = Math.abs(printLpi - lensLpi);
  return beat === 0 ? Infinity : 1 / beat;
}
