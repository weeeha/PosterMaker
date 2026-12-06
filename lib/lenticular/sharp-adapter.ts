/**
 * The only lenticular file that imports sharp. It turns input images into
 * `RowSource`s and streams the interlacer's output into a TIFF, so the pure
 * modules stay testable without an image library.
 *
 * Frames are first written as raw pixel files at the exact output size. Reading
 * a band is then a plain file read at an offset, with no decoding, which keeps
 * memory flat for full-sheet prints.
 */
import { open, stat } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import { interlace, type RowSource } from "./interlace.ts";

const CHANNELS = 3;

/**
 * Resizes `input` to exactly width × height (cropping to fill, never
 * stretching), flattens any alpha onto white, and writes raw RGB to `rawPath`.
 * `zoom` above 1 magnifies about the centre: 1.1 shows the middle 1/1.1 of
 * the picture, for zoom frames.
 */
export async function prepareFrame(
  input: string | Buffer,
  width: number,
  height: number,
  rawPath: string,
  opts: { zoom?: number } = {},
): Promise<void> {
  const zoom = opts.zoom ?? 1;
  if (!(zoom >= 1)) throw new RangeError(`zoom must be 1 or more (got ${zoom})`);
  const zw = Math.round(width * zoom);
  const zh = Math.round(height * zoom);
  let img = sharp(input, { limitInputPixels: false }).resize(zw, zh, { fit: "cover" });
  if (zw !== width || zh !== height) {
    // extract after resize crops the resized image, centred
    img = img.extract({ left: Math.floor((zw - width) / 2), top: Math.floor((zh - height) / 2), width, height });
  }
  img = img
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .raw();
  await pipeline(img, createWriteStream(rawPath));
  const { size } = await stat(rawPath);
  const expected = width * height * CHANNELS;
  if (size !== expected) {
    throw new Error(`${rawPath} is ${size} bytes, expected ${expected} (${width}×${height} RGB)`);
  }
}

/** A raw RGB file as a `RowSource`. Call `close()` when done. */
export async function rawFileRowSource(
  rawPath: string,
  width: number,
  height: number,
): Promise<RowSource & { close(): Promise<void> }> {
  const fh = await open(rawPath, "r");
  const rowBytes = width * CHANNELS;
  return {
    width,
    height,
    channels: CHANNELS,
    async readRows(y0, count) {
      const buf = new Uint8Array(rowBytes * count);
      const { bytesRead } = await fh.read(buf, 0, buf.length, y0 * rowBytes);
      if (bytesRead !== buf.length) throw new Error(`short read at row ${y0} of ${rawPath}`);
      return buf;
    },
    close: () => fh.close(),
  };
}

export interface WriteInterlacedOptions {
  lensPx: number;
  ppi: number;
  bandRows?: number;
}

/**
 * Interlaces `frames` and writes an RGB TIFF tagged with `ppi`, so it prints at
 * the size it was made for. LZW compression is lossless; nothing is resampled.
 */
export async function writeInterlacedTiff(frames: RowSource[], out: string, opts: WriteInterlacedOptions): Promise<void> {
  const { width, height, channels } = frames[0];
  const stream = new PassThrough({ highWaterMark: width * channels * 64 });
  // sharp is a writable stream when created with only raw options: pipe the
  // rows in, and toFile() resolves once the TIFF is written.
  const encoder = sharp({ raw: { width, height, channels: channels as 3 }, limitInputPixels: false });
  stream.pipe(encoder);
  const written = encoder
    .tiff({ compression: "lzw", xres: opts.ppi / 25.4, yres: opts.ppi / 25.4, resolutionUnit: "inch" })
    .toFile(out);

  try {
    await interlace(frames, {
      async writeRows(_y0, rows) {
        if (!stream.write(rows)) await new Promise<void>((r) => stream.once("drain", () => r()));
      },
    }, { lensPx: opts.lensPx, bandRows: opts.bandRows });
  } catch (err) {
    stream.destroy(err as Error);
    throw err;
  }
  stream.end();
  await written;

  const meta = await sharp(out, { limitInputPixels: false }).metadata();
  if (meta.width !== width || meta.height !== height) {
    throw new Error(`wrote ${meta.width}×${meta.height}, expected ${width}×${height}`);
  }
  if (meta.density === undefined || Math.abs(meta.density - opts.ppi) > 0.5) {
    throw new Error(`file is tagged ${meta.density} dpi, expected ${opts.ppi}; it would print at the wrong size`);
  }
}
