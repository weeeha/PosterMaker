/**
 * Writes the lenticular pitch-test page as a 1-bit TIFF at the interlace
 * resolution, tagged with its true DPI so it prints at 100% scale.
 *
 *   npm run lenticular:pitch-test -- [--letter | --portrait] [--nominal 100] [--span 1] [--step 0.1] [--ppi 1200] [--out path]
 *
 * --portrait: use when the lens ridges run along the sheet's long (44 cm) side.
 * --letter: an 8.0 x 10.0 in page for a US Letter cut sheet (15 rows, default
 *   span 0.7). Print it portrait, so the stripes run along the paper feed.
 *
 * First run: the default ladder, 99.0 to 101.0 in 0.1 steps. If the best row
 * sits between two rungs, run again around it with a finer step, for example
 * --nominal 99.7 --span 0.2 --step 0.02.
 */
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { pitchTestLayout, renderStripes, type PitchTestLayout } from "../lib/lenticular/pitch-test.ts";

const { values } = parseArgs({
  options: {
    nominal: { type: "string", default: "100" },
    span: { type: "string" },
    step: { type: "string", default: "0.1" },
    ppi: { type: "string", default: "1200" },
    out: { type: "string" },
    portrait: { type: "boolean", default: false },
    letter: { type: "boolean", default: false },
  },
});

const nominalLpi = Number(values.nominal);
const spanLpi = values.span === undefined ? undefined : Number(values.span);
const stepLpi = Number(values.step);
const ppi = Number(values.ppi);
for (const [name, v] of Object.entries({ nominalLpi, spanLpi, stepLpi, ppi })) {
  if (v !== undefined && !Number.isFinite(v)) throw new Error(`--${name} is not a number`);
}

const paper = values.letter ? "letter" : "sheet";
const orientation = values.portrait ? "portrait" : "landscape";
const pageName = paper === "letter" ? "letter" : orientation;
const out = resolve(values.out ?? `output/lenticular/pitch-test-${nominalLpi}lpi-${ppi}ppi-${pageName}.tiff`);
const layout = pitchTestLayout({ nominalLpi, spanLpi, stepLpi, ppi, orientation, paper });
const decimals = Math.max(1, (String(stepLpi).split(".")[1] ?? "").length);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const FONT = `font-family="Helvetica, Arial, sans-serif"`;

function headerSvg(l: PitchTestLayout): string {
  const fs = Math.round(0.14 * l.ppi);
  const title = Math.round(0.2 * l.ppi);
  const first = l.rows[0].lpi.toFixed(decimals);
  const last = l.rows[l.rows.length - 1].lpi.toFixed(decimals);
  const ruler = `${l.ruler.lengthIn.toFixed(2)} in`;
  const lines =
    l.paper === "letter"
      ? [
          `1. Print portrait at 100% scale, no fit to page. The ruler must measure ${ruler}.`,
          `2. Lay the lens sheet on top: ridges up, running top to bottom, liner on.`,
          `3. The row that is one even tone, with no dark-to-light ramp, is the true pitch.`,
          `    Tilt to confirm: the right row flips black to white all at once.`,
        ]
      : [
          `1. Print at 100% scale (no fit to page), exactly the way the poster will be printed. The ruler below must measure ${ruler}.`,
          `2. Lay an uncut lens sheet on top: ridges up, running top to bottom, release liner left on.`,
          `3. Find the row that looks like one even tone, with no dark and light bands. Its number is this sheet's true pitch.`,
          `    To confirm, tilt the sheet: the right row flips from black to white all at once. If two rows tie, the pitch is between them.`,
        ];
  const titleText =
    l.paper === "letter"
      ? `Pitch test · ${l.nominalLpi} LPI · ${l.ppi} ppi · ${first} to ${last}`
      : `Lenticular pitch test · nominal ${l.nominalLpi} LPI · ${l.ppi} ppi · ${first} to ${last} LPI`;
  const text = lines
    .map((t, i) => `<text x="0" y="${Math.round(title * 1.25 + fs + i * fs * 1.3)}" font-size="${fs}">${esc(t)}</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${l.header.width}" height="${l.header.height}" ${FONT} fill="#000">
<text x="0" y="${Math.round(title * 0.85)}" font-size="${title}" font-weight="bold">${esc(titleText)}</text>
${text}</svg>`;
}

function rulerSvg(l: PitchTestLayout): { svg: string; width: number } {
  const tickW = 3;
  const width = l.ruler.width + tickW;
  const long = Math.round(0.22 * l.ppi);
  const short = Math.round(0.1 * l.ppi);
  const fs = Math.round(0.12 * l.ppi);
  let body = `<rect x="0" y="0" width="${width}" height="${tickW}"/>`;
  for (let i = 0; i <= l.ruler.lengthIn * 10; i++) {
    const x = Math.round((i * l.ppi) / 10); // exact pixel positions, no float drift
    const h = i % 10 === 0 ? long : i % 5 === 0 ? Math.round((long + short) / 2) : short;
    body += `<rect x="${x}" y="0" width="${tickW}" height="${h}"/>`;
    if (i % 10 === 0) body += `<text x="${x + 2 * tickW}" y="${long}" font-size="${fs}">${i / 10}</text>`;
  }
  body += `<text x="${width + Math.round(0.15 * l.ppi)}" y="${long}" font-size="${fs}">inches</text>`;
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${l.header.width}" height="${l.ruler.height}" ${FONT} fill="#000">${body}</svg>`,
    width: l.header.width,
  };
}

function labelsSvg(l: PitchTestLayout): string {
  const big = Math.round(0.2 * l.ppi);
  const small = Math.round(0.1 * l.ppi);
  const body = l.rows
    .map((r) => {
      const y = r.y - l.labels.y;
      const weight = r.isNominal ? ` font-weight="bold"` : "";
      const tag = r.isNominal ? " nominal" : "";
      return (
        `<text x="0" y="${y + Math.round(r.height * 0.52)}" font-size="${big}"${weight}>${r.lpi.toFixed(decimals)}</text>` +
        `<text x="0" y="${y + Math.round(r.height * 0.9)}" font-size="${small}">${r.pxPerLens.toFixed(3)} px${tag}</text>`
      );
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${l.labels.width}" height="${l.labels.height}" ${FONT} fill="#000">${body}</svg>`;
}

const started = Date.now();
const page = renderStripes(layout);
const ruler = rulerSvg(layout);

mkdirSync(dirname(out), { recursive: true });

// Pass 1: draw the text over the stripes. Compositing SVG adds an alpha band,
// which 1-bit fax compression refuses, so the result comes back as raw pixels.
const drawn = await sharp(Buffer.from(page.buffer, page.byteOffset, page.byteLength), {
  raw: { width: layout.widthPx, height: layout.heightPx, channels: 1 },
  limitInputPixels: false,
})
  .composite([
    { input: Buffer.from(headerSvg(layout)), top: layout.header.y, left: layout.header.x },
    { input: Buffer.from(ruler.svg), top: layout.ruler.y, left: layout.ruler.x },
    { input: Buffer.from(labelsSvg(layout)), top: layout.labels.y, left: layout.labels.x },
  ])
  .raw()
  .toBuffer({ resolveWithObject: true });

// Pass 2: keep the grey band only, snap to pure black and white, write 1-bit.
await sharp(drawn.data, { raw: drawn.info, limitInputPixels: false })
  .extractChannel(0)
  .threshold(128)
  .tiff({
    compression: "ccittfax4",
    bitdepth: 1,
    xres: layout.ppi / 25.4, // sharp takes pixels per mm
    yres: layout.ppi / 25.4,
    resolutionUnit: "inch",
  })
  .toFile(out);

const meta = await sharp(out, { limitInputPixels: false }).metadata();
if (meta.width !== layout.widthPx || meta.height !== layout.heightPx) {
  throw new Error(`wrote ${meta.width}×${meta.height}, expected ${layout.widthPx}×${layout.heightPx}`);
}
if (meta.density === undefined || Math.abs(meta.density - layout.ppi) > 0.5) {
  throw new Error(`file is tagged ${meta.density} dpi, expected ${layout.ppi}; it would print at the wrong size`);
}

console.log(
  [
    `wrote ${out}`,
    `${layout.widthPx} × ${layout.heightPx} px at ${meta.density} dpi = ${layout.widthIn.toFixed(2)} × ${layout.heightIn.toFixed(2)} in`,
    `${layout.rows.length} rows, ${layout.rows[0].lpi} to ${layout.rows[layout.rows.length - 1].lpi} LPI, in ${((Date.now() - started) / 1000).toFixed(1)} s`,
  ].join("\n"),
);
