/**
 * The interlacer: a per-row column gather. Output pixel (x, y) is frame
 * `columnFrameMap[x]` at the same (x, y). Nothing depends on other rows, so the
 * image is processed in bands of rows and memory stays flat whatever the print
 * size (a full sheet is 20,400 × 15,600 px; whole frames would be ~1 GB each).
 *
 * No image library here: frames come in through `RowSource`, the result goes
 * out through `RowSink`. `sharp-adapter.ts` connects both to files.
 */
import { MIN_PX_PER_FRAME, frameIndexForColumn } from "./pitch.ts";

/** A frame that can hand over rows of packed pixels on demand. */
export interface RowSource {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  /** Rows y0 .. y0 + count - 1, packed, `width * channels` bytes per row. */
  readRows(y0: number, count: number): Promise<Uint8Array>;
}

/**
 * A frame made by mixing two frames row by row: `t` = 0 is all `a`, 1 is all
 * `b`. Mixed on the fly, so a morph needs no extra full-size frame on disk.
 */
export function blendRowSource(a: RowSource, b: RowSource, t: number): RowSource {
  if (!(t >= 0 && t <= 1)) throw new RangeError(`blend amount must be 0 to 1 (got ${t})`);
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) {
    throw new RangeError(`cannot blend ${a.width}×${a.height}×${a.channels} with ${b.width}×${b.height}×${b.channels}`);
  }
  return {
    width: a.width,
    height: a.height,
    channels: a.channels,
    async readRows(y0, count) {
      const [ra, rb] = await Promise.all([a.readRows(y0, count), b.readRows(y0, count)]);
      const out = new Uint8Array(ra.length);
      for (let i = 0; i < ra.length; i++) out[i] = Math.round(ra[i] + (rb[i] - ra[i]) * t);
      return out;
    },
  };
}

/** Receives interlaced rows in order, top to bottom. */
export interface RowSink {
  writeRows(y0: number, rows: Uint8Array): Promise<void> | void;
}

export interface InterlaceOptions {
  /** Lens width in output pixels, as a float. See `pxPerLens`. */
  lensPx: number;
  /** Rows per band. Larger is faster, smaller uses less memory. Default 256. */
  bandRows?: number;
}

/** Frame index for every output column. Computed once, reused for every row. */
export function columnFrameMap(width: number, lensPx: number, frameCount: number): Uint8Array {
  if (frameCount > 255) throw new RangeError(`at most 255 frames (got ${frameCount})`);
  const map = new Uint8Array(width);
  for (let x = 0; x < width; x++) map[x] = frameIndexForColumn(x, lensPx, frameCount);
  return map;
}

/** The map as runs of adjacent columns from one frame: [start, end, frame] triples. */
function runs(map: Uint8Array): number[] {
  const out: number[] = [];
  let start = 0;
  for (let x = 1; x <= map.length; x++) {
    if (x === map.length || map[x] !== map[start]) {
      out.push(start, x, map[start]);
      start = x;
    }
  }
  return out;
}

export async function interlace(frames: RowSource[], sink: RowSink, opts: InterlaceOptions): Promise<void> {
  if (frames.length < 2) throw new RangeError(`need at least 2 frames (got ${frames.length})`);
  const { width, height, channels } = frames[0];
  for (const [i, f] of frames.entries()) {
    if (f.width !== width || f.height !== height || f.channels !== channels) {
      throw new RangeError(
        `frame ${i} is ${f.width}×${f.height}×${f.channels}, frame 0 is ${width}×${height}×${channels}; frames must match exactly`,
      );
    }
  }
  const perFrame = opts.lensPx / frames.length;
  if (perFrame < MIN_PX_PER_FRAME) {
    throw new RangeError(
      `${frames.length} frames in a ${opts.lensPx.toFixed(3)} px lens leaves ${perFrame.toFixed(2)} px per frame; the minimum is ${MIN_PX_PER_FRAME}`,
    );
  }

  const spans = runs(columnFrameMap(width, opts.lensPx, frames.length));
  const band = Math.max(1, Math.floor(opts.bandRows ?? 256));
  const rowBytes = width * channels;

  for (let y0 = 0; y0 < height; y0 += band) {
    const count = Math.min(band, height - y0);
    const bands = await Promise.all(frames.map((f) => f.readRows(y0, count)));
    for (const [i, b] of bands.entries()) {
      if (b.length !== rowBytes * count) {
        throw new Error(`frame ${i} returned ${b.length} bytes for ${count} rows, expected ${rowBytes * count}`);
      }
    }
    const out = new Uint8Array(rowBytes * count);
    for (let r = 0; r < count; r++) {
      const rowStart = r * rowBytes;
      for (let s = 0; s < spans.length; s += 3) {
        const from = rowStart + spans[s] * channels;
        const to = rowStart + spans[s + 1] * channels;
        out.set(bands[spans[s + 2]].subarray(from, to), from);
      }
    }
    await sink.writeRows(y0, out);
  }
}
