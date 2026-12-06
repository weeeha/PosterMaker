/**
 * Layout and pixels for the lenticular pitch-test page. Pure: no image library,
 * so the geometry is testable. `scripts/lenticular-pitch-test.ts` adds the text
 * and writes the file.
 *
 * How the test works: each row is interlaced as 2 frames (black, white) at one
 * candidate pitch. Seen through the real lens, a row whose pitch matches the
 * lens looks like one even tone that flips between black and white as you tilt.
 * A row that is off by d LPI shows dark and light bands every 1/d inches, so the
 * rows are made long (15.7 in): 0.1 LPI off is a band every 10 in, which is
 * still visible as a half-dark row.
 *
 * The page fits inside 17.0 × 13.0 in so an uncut 44 × 34 cm lens sheet can be
 * laid over all of it at once. Reading the test uses no lens material.
 */
import { frameIndexForColumn, pitchLadder, pxPerLens, type PitchLadderOptions } from "./pitch.ts";

export interface PitchTestOptions extends PitchLadderOptions {
  /** Output resolution. Must match the poster's interlace resolution. Default 1200. */
  ppi?: number;
  /**
   * "landscape" (default) when the lens ridges run along the sheet's short
   * 34 cm side, so the sheet lies 17 in wide over the page. "portrait" when they
   * run along the long side: the sheet is turned, the page is 13 in wide and the
   * rows are shorter (11.7 in, still more than one band at 0.1 LPI off).
   */
  orientation?: "landscape" | "portrait";
  /**
   * "sheet" (default) fills an uncut 44 × 34 cm lens sheet from the roll.
   * "letter" fits a US Letter cut sheet: an 8.0 × 10.0 in page (inside the
   * printer's margins), 15 rows of 6.8 in, a 6 in ruler. Orientation is ignored.
   * Shorter rows mean a 0.1 LPI miss shows as a dark-to-light ramp rather than
   * a full band, which still reads, and matches the width of a Letter poster.
   */
  paper?: "sheet" | "letter";
}

export interface PitchTestRow {
  lpi: number;
  pxPerLens: number;
  isNominal: boolean;
  /** Top of the striped band, in px. */
  y: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PitchTestLayout {
  paper: "sheet" | "letter";
  ppi: number;
  nominalLpi: number;
  widthPx: number;
  heightPx: number;
  widthIn: number;
  heightIn: number;
  header: Rect;
  ruler: Rect & { lengthIn: number };
  labels: Rect;
  /** Horizontal extent of every row's stripes. */
  stripes: { x: number; width: number };
  rows: PitchTestRow[];
}

/** Everything in inches; converted to px once, in `pitchTestLayout`. */
export const PAGE = {
  marginIn: 0.2,
  headerIn: 1.0,
  rulerIn: 0.5,
  rulerLengthIn: 10,
  labelColumnIn: 0.9,
  rowIn: 0.42,
  rowGapIn: 0.1,
} as const;

export function pitchTestLayout(opts: PitchTestOptions): PitchTestLayout {
  const ppi = opts.ppi ?? 1200;
  const px = (inches: number) => Math.round(inches * ppi);
  const letter = opts.paper === "letter";
  // Letter has room for 15 rows, so its default ladder is 99.3 to 100.7.
  const ladder = pitchLadder({ ...opts, spanLpi: opts.spanLpi ?? (letter ? 0.7 : 1) });
  const portrait = opts.orientation === "portrait";
  // Sheet pages fit inside a 44 x 34 cm (17.32 x 13.39 in) sheet with a little
  // to spare. The Letter page stays inside 8.5 x 11 in less the printer's margins.
  const widthIn = letter ? 8.0 : portrait ? 13.0 : 17.0;
  const maxHeightIn = letter ? 10.0 : portrait ? 17.0 : 13.0;
  const rulerLengthIn = letter ? 6 : PAGE.rulerLengthIn;

  const m = PAGE.marginIn;
  const rowsTopIn = m + PAGE.headerIn + PAGE.rulerIn + 0.15;
  const heightIn = rowsTopIn + ladder.length * (PAGE.rowIn + PAGE.rowGapIn) - PAGE.rowGapIn + m;
  if (heightIn > maxHeightIn + 1e-9) {
    throw new RangeError(
      `${ladder.length} rows need ${heightIn.toFixed(2)} in, more than the ${maxHeightIn} in the ${letter ? "Letter page" : "lens sheet"} allows. Use a larger step or a smaller span.`,
    );
  }

  const stripesXIn = m + PAGE.labelColumnIn;
  const rows = ladder.map((lpi, i) => ({
    lpi,
    pxPerLens: pxPerLens(ppi, lpi),
    isNominal: lpi === opts.nominalLpi,
    y: px(rowsTopIn + i * (PAGE.rowIn + PAGE.rowGapIn)),
    height: px(PAGE.rowIn),
  }));

  return {
    paper: letter ? "letter" : "sheet",
    ppi,
    nominalLpi: opts.nominalLpi,
    widthIn,
    heightIn,
    widthPx: px(widthIn),
    heightPx: px(heightIn),
    header: { x: px(m), y: px(m), width: px(widthIn - 2 * m), height: px(PAGE.headerIn) },
    ruler: {
      x: px(m),
      y: px(m + PAGE.headerIn),
      width: px(rulerLengthIn) + 1,
      height: px(PAGE.rulerIn),
      lengthIn: rulerLengthIn,
    },
    labels: { x: px(m), y: px(rowsTopIn), width: px(PAGE.labelColumnIn), height: px(heightIn - rowsTopIn - m) },
    stripes: { x: px(stripesXIn), width: px(widthIn - m) - px(stripesXIn) },
    rows,
  };
}

/**
 * One row of stripes: 0 (black) for frame 0, 255 (white) for frame 1. The
 * column index is counted from the start of the stripes, so every row starts
 * on a lens edge.
 */
export function stripeRow(widthPx: number, lensPx: number): Uint8Array {
  const out = new Uint8Array(widthPx);
  for (let x = 0; x < widthPx; x++) {
    out[x] = frameIndexForColumn(x, lensPx, 2) === 0 ? 0 : 255;
  }
  return out;
}

/**
 * The whole page as 8-bit greyscale, white background, stripes drawn. Text and
 * the ruler are added on top by the script. One byte per pixel: about 320 MB
 * for the default page, which Node handles; rows are copied, not recomputed.
 */
export function renderStripes(layout: PitchTestLayout): Uint8Array {
  const { widthPx, heightPx, stripes } = layout;
  const page = new Uint8Array(widthPx * heightPx).fill(255);
  for (const row of layout.rows) {
    const line = stripeRow(stripes.width, row.pxPerLens);
    for (let y = row.y; y < row.y + row.height; y++) {
      page.set(line, y * widthPx + stripes.x);
    }
  }
  return page;
}
