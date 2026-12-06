import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bandSpacingIn,
  frameBudget,
  frameIndexForColumn,
  lensIndexForColumn,
  maxRecommendedFrames,
  pitchLadder,
  pxPerLens,
  snapToWholeLenses,
} from "./pitch.ts";

const PPI = 1200;

test("pxPerLens keeps the fractional part", () => {
  assert.equal(pxPerLens(PPI, 100), 12);
  assert.equal(pxPerLens(PPI, 50), 24);
  assert.ok(Math.abs(pxPerLens(PPI, 99.7) - 12.0361) < 1e-4);
  assert.throws(() => pxPerLens(PPI, 0), RangeError);
});

test("integer pitch: 2 frames x 6 px repeat exactly", () => {
  const lens = pxPerLens(PPI, 100);
  const expected = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1];
  for (const start of [0, 12, 9348]) {
    const got = expected.map((_, i) => frameIndexForColumn(start + i, lens, 2));
    assert.deepEqual(got, expected, `lens starting at column ${start}`);
  }
});

test("integer pitch: 4 frames x 3 px", () => {
  const lens = pxPerLens(PPI, 100);
  const got = Array.from({ length: 12 }, (_, x) => frameIndexForColumn(x, lens, 4));
  assert.deepEqual(got, [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3]);
});

/** Column where each lens starts, found by scanning lens indices. */
function lensStarts(widthPx: number, lens: number): number[] {
  const starts: number[] = [];
  let prev = -1;
  for (let x = 0; x < widthPx; x++) {
    const k = lensIndexForColumn(x, lens);
    if (k !== prev) {
      assert.equal(k, prev + 1, `lens index jumped at column ${x}`);
      starts.push(x);
      prev = k;
    }
  }
  return starts;
}

for (const [label, lpi, widthPx] of [
  ["Letter art, 99.7 LPI", 99.7, 9360],
  ["full sheet, 99.7 LPI", 99.7, 20400],
  ["full sheet, 100.3 LPI", 100.3, 20400],
] as const) {
  test(`fractional pitch stays within 0.5 px to the last column (${label})`, () => {
    const lens = pxPerLens(PPI, lpi);
    const starts = lensStarts(widthPx, lens);
    let worst = 0;
    starts.forEach((x, k) => {
      worst = Math.max(worst, Math.abs(x - k * lens));
    });
    assert.ok(worst <= 0.5 + 1e-9, `worst lens-edge error ${worst} px`);

    // The rounding approach this replaces would be this far off at the far edge.
    const naiveDrift = (starts.length - 1) * Math.abs(Math.round(lens) - lens);
    assert.ok(naiveDrift > 20, `naive drift ${naiveDrift} px should be large`);
  });
}

test("property: every lens shows every frame once, in order, evenly", () => {
  for (const lpi of [99.7, 100, 100.3, 49.85, 50]) {
    const lens = pxPerLens(PPI, lpi);
    for (const frames of [2, 3, 4, 8]) {
      if (lens / frames < 2) continue;
      const runs = new Map<number, number[]>(); // lens index -> frame per column
      for (let x = 0; x < 20400; x++) {
        const k = lensIndexForColumn(x, lens);
        const f = frameIndexForColumn(x, lens, frames);
        if (!runs.has(k)) runs.set(k, []);
        runs.get(k)!.push(f);
      }
      // Skip the first and last lens: they can be cut by the image edge.
      const ks = [...runs.keys()].slice(1, -1);
      for (const k of ks) {
        const cols = runs.get(k)!;
        const sorted = [...cols].sort((a, b) => a - b);
        assert.deepEqual(cols, sorted, `frames out of order under lens ${k} (${lpi} LPI, ${frames} frames)`);
        const counts = Array.from({ length: frames }, (_, f) => cols.filter((c) => c === f).length);
        assert.ok(Math.min(...counts) >= 1, `a frame is missing under lens ${k} (${lpi} LPI, ${frames} frames)`);
        assert.ok(
          Math.max(...counts) - Math.min(...counts) <= 1,
          `uneven frame widths ${counts} under lens ${k} (${lpi} LPI, ${frames} frames)`,
        );
      }
    }
  }
});

test("frame budget on a 100 LPI sheet", () => {
  assert.equal(frameBudget(PPI, 100, 2).level, "ok");
  assert.equal(frameBudget(PPI, 100, 4).level, "ok");
  assert.equal(frameBudget(PPI, 100, 4).pxPerFrame, 3);
  assert.equal(frameBudget(PPI, 100, 5).level, "warn");
  assert.equal(frameBudget(PPI, 100, 8).level, "error");
  assert.equal(frameBudget(PPI, 50, 8).level, "ok");
  assert.equal(maxRecommendedFrames(PPI, 100), 4);
  assert.equal(maxRecommendedFrames(PPI, 50), 8);
});

test("snapToWholeLenses lands on lens edges at every pitch", () => {
  assert.equal(snapToWholeLenses(7.8, [50, 100]), 7.8);
  assert.equal(snapToWholeLenses(7.81, [50, 100]), 7.8);
  assert.equal(snapToWholeLenses(17.0, [100]), 17);
  assert.equal(snapToWholeLenses(17.037, [100]), 17.03);
  assert.equal(snapToWholeLenses(17.037, [50, 100]), 17.02);
  for (const w of [7.8, 17.02]) {
    for (const l of [50, 100]) {
      const lenses = w * l;
      assert.ok(Math.abs(lenses - Math.round(lenses)) < 1e-9, `${w} in at ${l} LPI = ${lenses} lenses`);
    }
  }
});

test("pitch ladder: 99.0 to 101.0 in 0.1 steps, clean numbers", () => {
  const ladder = pitchLadder({ nominalLpi: 100 });
  assert.equal(ladder.length, 21);
  assert.equal(ladder[0], 99);
  assert.equal(ladder[10], 100);
  assert.equal(ladder[20], 101);
  assert.equal(ladder[3], 99.3);
  for (let i = 1; i < ladder.length; i++) assert.ok(ladder[i] > ladder[i - 1]);

  const fine = pitchLadder({ nominalLpi: 99.7, spanLpi: 0.2, stepLpi: 0.02 });
  assert.deepEqual(fine.slice(0, 3), [99.5, 99.52, 99.54]);
  assert.equal(fine.length, 21);
});

test("band spacing: 0.1 LPI off gives a band every 10 in", () => {
  assert.ok(Math.abs(bandSpacingIn(100, 99.9) - 10) < 1e-9);
  assert.equal(bandSpacingIn(100, 100), Infinity);
});
