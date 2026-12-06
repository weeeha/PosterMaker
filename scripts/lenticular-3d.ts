/**
 * Layered 3D lenticular print, the old-postcard way: flat cut-out layers that
 * slide sideways between views, so each eye sees a slightly different picture.
 *
 *   npm run lenticular:3d -- --layer back.png:36 --layer mid.png:0:key --layer front.png:-44:key [--views 4] [--size-in 7.8] [--reverse] [--despill-all] [--out path] [--previews dir]
 *
 * Layers go back to front. `path:depth` where depth is the shift in px
 * between neighbouring views at print resolution: positive sits behind the
 * paper, 0 on it, negative floats in front. `:key` cuts out a flat background
 * colour, the one most of the four corners share (paint cut-outs on flat
 * magenta). Pictures are square-cropped to fill the art. `--despill-all`
 * takes the key's tint off every pixel of the cut-outs, not just their edges
 * (for photoreal layers whose thin parts pick up the backdrop colour).
 *
 * Print with the lens ridges running top to bottom: 3D needs the two eyes,
 * which sit side by side, to land on different strips. If the depth reads
 * inside out on the real sheet, run again with --reverse.
 */
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { chromaKey, keyColour, layerShifts } from "../lib/lenticular/layers.ts";
import { frameBudget, pxPerLens } from "../lib/lenticular/pitch.ts";
import { rawFileRowSource, writeInterlacedTiff } from "../lib/lenticular/sharp-adapter.ts";

const { values } = parseArgs({
  options: {
    layer: { type: "string", multiple: true },
    views: { type: "string", default: "4" },
    lpi: { type: "string", default: "100" },
    ppi: { type: "string", default: "1200" },
    "size-in": { type: "string", default: "7.8" },
    reverse: { type: "boolean", default: false },
    "despill-all": { type: "boolean", default: false },
    out: { type: "string", default: "output/lenticular/letter/6-station-3d.tiff" },
    previews: { type: "string" },
  },
});

const views = Number(values.views);
const lpi = Number(values.lpi);
const ppi = Number(values.ppi);
const S = Math.round(Number(values["size-in"]) * ppi);
const specs = (values.layer ?? []).map((arg) => {
  const m = /^(.+?):(-?\d+(?:\.\d+)?)(:key)?$/.exec(arg);
  if (!m) throw new Error(`--layer must be path:depth or path:depth:key (got ${arg})`);
  return { path: resolve(m[1]), depth: Number(m[2]), key: Boolean(m[3]) };
});
if (specs.length < 2) throw new Error("give at least two --layer, back to front");
if (specs[0].key) throw new Error("the back layer fills the frame; it cannot be keyed");
const budget = frameBudget(ppi, lpi, views);
if (budget.level === "error") throw new Error(budget.message);
if (budget.message) console.warn(`warning: ${budget.message}`);

const shifts = specs.map((s) => layerShifts(views, s.depth, values.reverse));
const M = Math.max(1, ...shifts.flat().map(Math.abs)); // margin so a shifted layer never runs out
const W = S + 2 * M;

/** Each layer once, at print size, widened by M on both sides: RGB for the back, RGBA for cut-outs. */
async function loadLayer(spec: (typeof specs)[number], i: number): Promise<{ data: Buffer; ch: number }> {
  let img: ReturnType<typeof sharp>;
  if (spec.key) {
    const { data, info } = await sharp(spec.path).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    const key = keyColour(data, info.width, info.height);
    const rgba = chromaKey(data, key, { despillAll: values["despill-all"] });
    img = sharp(Buffer.from(rgba.buffer), { raw: { width: info.width, height: info.height, channels: 4 } })
      .resize(S, S, { fit: "cover" })
      .extend({ left: M, right: M, extendWith: "copy" }); // a cut-out that runs off the edge keeps running, not a gap
  } else {
    img = sharp(spec.path, { limitInputPixels: false })
      .resize(S, S, { fit: "cover" })
      .flatten({ background: "#ffffff" })
      .toColourspace("srgb")
      .extend({ left: M, right: M, extendWith: i === 0 ? "mirror" : "copy" });
  }
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  if (info.width !== W || info.height !== S) throw new Error(`layer ${spec.path} came out ${info.width}×${info.height}, expected ${W}×${S}`);
  return { data, ch: info.channels };
}

const layers = [];
for (const [i, s] of specs.entries()) layers.push(await loadLayer(s, i));
if (layers[0].ch !== 3) throw new Error("back layer must be RGB");

const tmp = await mkdtemp(join(process.env.TMPDIR ?? "/tmp", "lenticular-3d-"));
const out = resolve(values.out);
try {
  const viewFiles: string[] = [];
  for (let v = 0; v < views; v++) {
    const file = join(tmp, `view-${v}.rgb`);
    const ws = createWriteStream(file);
    const row = Buffer.alloc(S * 3);
    for (let y = 0; y < S; y++) {
      const back = layers[0];
      const b0 = (y * W + M - shifts[0][v]) * 3;
      back.data.copy(row, 0, b0, b0 + S * 3);
      for (let l = 1; l < layers.length; l++) {
        const { data, ch } = layers[l];
        let p = (y * W + M - shifts[l][v]) * ch;
        for (let x = 0, q = 0; x < S; x++, p += ch, q += 3) {
          const a = ch === 4 ? data[p + 3] : 255;
          if (a === 0) continue;
          if (a === 255) { row[q] = data[p]; row[q + 1] = data[p + 1]; row[q + 2] = data[p + 2]; continue; }
          for (let c = 0; c < 3; c++) row[q + c] = (data[p + c] * a + row[q + c] * (255 - a) + 127) / 255;
        }
      }
      if (!ws.write(Buffer.from(row))) await new Promise<void>((r) => ws.once("drain", () => r()));
    }
    await new Promise<void>((r, j) => { ws.once("error", j); ws.end(() => r()); });
    viewFiles.push(file);
    console.log(`view ${v + 1} of ${views}: shifts ${shifts.map((s) => s[v]).join(", ")} px`);

    if (values.previews) {
      await mkdir(values.previews, { recursive: true });
      await sharp(await readFile(file), { raw: { width: S, height: S, channels: 3 }, limitInputPixels: false })
        .resize(1024, 1024)
        .jpeg({ quality: 85 })
        .toFile(join(values.previews, `view-${v + 1}.jpg`));
    }
  }

  const sources = await Promise.all(viewFiles.map((f) => rawFileRowSource(f, S, S)));
  await mkdir(dirname(out), { recursive: true });
  try {
    await writeInterlacedTiff(sources, out, { lensPx: pxPerLens(ppi, lpi), ppi });
  } finally {
    await Promise.all(sources.map((s) => s.close()));
  }
  console.log(`${out}: ${S}×${S} px, ${(S / ppi).toFixed(2)} in square at ${ppi} ppi, ${views} views, ${lpi} LPI. Print at 100%, ridges top to bottom.`);
} finally {
  await rm(tmp, { recursive: true, force: true });
}
