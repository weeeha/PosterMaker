/**
 * Writes a lenticular print as a 1200 ppi TIFF, ready to print at 100%.
 *
 *   npm run lenticular:flip -- [--effect flip|morph|zoom] [--a first.png --b second.png] [--lpi 100] [--width-in 7.8] [--height-in 9.6] [--out path] [--previews dir]
 *   npm run lenticular:flip -- --effect motion --frame 1.png --frame 2.png --frame 3.png --frame 4.png [...]
 *
 * flip (default): two frames, --a then --b. With no images it makes the
 *   built-in test: a big "A" that flips to a "B", a bar that flips black to
 *   white, and a 6 in ruler to check the print scale.
 * morph: four frames that fade --a into --b (0, 1/3, 2/3, all of --b).
 * zoom: four frames of --a, each 10% closer (1.0x, 1.1x, 1.2x, 1.3x).
 * motion: four --frame pictures in the order given, such as four strides of
 *   a gallop. Make them with the same camera and framing so only the subject moves.
 * Four frames at 100 LPI and 1200 ppi get 3 px each, the thinnest that stays clean.
 *
 * --lpi is the sheet's measured pitch from the pitch test (Nick's 100 LPI
 * sheets measured 100.0 on 2026-12-03). Images are cropped to fill the art
 * area, never stretched. Print with the lens ridges running top to bottom.
 * --previews writes each frame at 1024 px wide as frame-1.jpg, frame-2.jpg...
 */
import { mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { planFrames } from "../lib/lenticular/effects.ts";
import { blendRowSource, type RowSource } from "../lib/lenticular/interlace.ts";
import { frameBudget, pxPerLens } from "../lib/lenticular/pitch.ts";
import { prepareFrame, rawFileRowSource, writeInterlacedTiff } from "../lib/lenticular/sharp-adapter.ts";

const { values } = parseArgs({
  options: {
    effect: { type: "string", default: "flip" },
    a: { type: "string" },
    b: { type: "string" },
    frame: { type: "string", multiple: true },
    lpi: { type: "string", default: "100" },
    ppi: { type: "string", default: "1200" },
    "width-in": { type: "string", default: "7.8" },
    "height-in": { type: "string", default: "9.6" },
    out: { type: "string" },
    previews: { type: "string" },
  },
});

const lpi = Number(values.lpi);
const ppi = Number(values.ppi);
const widthIn = Number(values["width-in"]);
const heightIn = Number(values["height-in"]);
for (const [name, v] of Object.entries({ lpi, ppi, widthIn, heightIn })) {
  if (!(Number.isFinite(v) && v > 0)) throw new Error(`--${name} must be a positive number`);
}
const effect = values.effect!;
const plan = planFrames(effect, { a: values.a, b: values.b, frames: values.frame });
const frameCount = plan.frames.length;

const budget = frameBudget(ppi, lpi, frameCount);
if (budget.level === "error") throw new Error(budget.message);
if (budget.message) console.warn(`warning: ${budget.message}`);

const width = Math.round(widthIn * ppi);
const height = Math.round(heightIn * ppi);
const lensPx = pxPerLens(ppi, lpi);
const builtIn = plan.images.length === 0;
const out = resolve(
  values.out ?? `output/lenticular/${builtIn ? "flip-test" : effect}-${lpi}lpi-${widthIn}x${heightIn}in.tiff`,
);

/** One built-in test frame. Everything except the letter and the bar is the same in both, so it prints unchanged. */
function testFrameSvg(letter: string, barBlack: boolean): Buffer {
  const i = (inches: number) => Math.round(inches * ppi);
  const m = i(0.3);
  let ruler = "";
  for (let t = 0; t <= 60; t++) {
    const x = m + Math.round((t * ppi) / 10);
    const h = t % 10 === 0 ? i(0.2) : t % 5 === 0 ? i(0.14) : i(0.08);
    ruler += `<rect x="${x}" y="${i(0.55)}" width="3" height="${h}"/>`;
    if (t % 10 === 0) ruler += `<text x="${x + 8}" y="${i(0.55) + i(0.2)}" font-size="${i(0.1)}">${t / 10}</text>`;
  }
  ruler += `<rect x="${m}" y="${i(0.55)}" width="${i(6) + 3}" height="3"/>`;
  ruler += `<text x="${m + i(6.15)}" y="${i(0.55) + i(0.2)}" font-size="${i(0.1)}">inches</text>`;
  const barTop = heightIn - 1.75;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="Helvetica, Arial, sans-serif" fill="#000">
<rect width="${width}" height="${height}" fill="#fff"/>
<text x="${m}" y="${i(0.42)}" font-size="${i(0.16)}" font-weight="bold">Flip test · ${lpi} LPI · 2 frames × ${(lensPx / 2).toFixed(2)} px · ${ppi} ppi · ridges top to bottom</text>
${ruler}
<text x="${width / 2}" y="${i(barTop - 0.6)}" font-size="${i(6)}" font-weight="bold" text-anchor="middle">${letter}</text>
<rect x="${m}" y="${i(barTop)}" width="${width - 2 * m}" height="${i(1)}" fill="${barBlack ? "#000" : "#fff"}" stroke="#000" stroke-width="${i(0.02)}"/>
<text x="${m}" y="${i(barTop + 1.25)}" font-size="${i(0.12)}">Tilt left and right: A turns into B, and the bar turns from black to white, all at once. Ruler must read 6.00 in.</text>
</svg>`);
}

const started = Date.now();
const tmp = join(dirname(out), `.frames-${process.pid}`);
await mkdir(tmp, { recursive: true });
const sources: Awaited<ReturnType<typeof rawFileRowSource>>[] = [];
/** Writes one prepared frame to a raw file and opens it. */
async function rawFrame(input: string | Buffer, zoom = 1) {
  const raw = join(tmp, `frame-${sources.length}.rgb`);
  await prepareFrame(input, width, height, raw, { zoom });
  const src = await rawFileRowSource(raw, width, height);
  sources.push(src);
  return src;
}
try {
  const images = builtIn ? [testFrameSvg("A", true), testFrameSvg("B", false)] : plan.images;
  const frames: RowSource[] = [];
  const loaded = new Map<number, RowSource>(); // unzoomed pictures, loaded once
  const picture = async (i: number) => {
    if (!loaded.has(i)) loaded.set(i, await rawFrame(images[i]));
    return loaded.get(i)!;
  };
  for (const step of plan.frames) {
    if ("blend" in step) {
      frames.push(blendRowSource(await picture(step.blend[0]), await picture(step.blend[1]), step.t));
    } else if (step.zoom === 1) {
      frames.push(await picture(step.image));
    } else {
      frames.push(await rawFrame(images[step.image], step.zoom));
    }
  }
  if (values.previews) {
    await mkdir(values.previews, { recursive: true });
    for (const [i, f] of frames.entries()) {
      const px = Buffer.from(await f.readRows(0, height));
      await sharp(px, { raw: { width, height, channels: 3 }, limitInputPixels: false })
        .resize(1024)
        .jpeg({ quality: 85 })
        .toFile(join(values.previews, `frame-${i + 1}.jpg`));
    }
  }
  await writeInterlacedTiff(frames, out, { lensPx, ppi });
} finally {
  await Promise.all(sources.map((s) => s.close()));
  await rm(tmp, { recursive: true, force: true });
}

console.log(
  [
    `wrote ${out}`,
    `${width} × ${height} px at ${ppi} dpi = ${widthIn} × ${heightIn} in`,
    `${effect}, ${lpi} LPI: ${lensPx.toFixed(3)} px per lens, ${frameCount} frames of ${(lensPx / frameCount).toFixed(2)} px, in ${((Date.now() - started) / 1000).toFixed(1)} s`,
  ].join("\n"),
);
