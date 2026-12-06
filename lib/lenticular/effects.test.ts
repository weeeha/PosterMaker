import { test } from "node:test";
import assert from "node:assert/strict";
import { planFrames } from "./effects.ts";
import { interlace, type RowSource } from "./interlace.ts";
import { pxPerLens } from "./pitch.ts";

function solid(width: number, height: number, value: number): RowSource {
  return {
    width,
    height,
    channels: 1,
    async readRows(_y0, count) {
      return new Uint8Array(width * count).fill(value);
    },
  };
}

test("motion keeps its four pictures in the order given", () => {
  const plan = planFrames("motion", { frames: ["p1.png", "p2.png", "p3.png", "p4.png"] });
  assert.deepEqual(plan.images, ["p1.png", "p2.png", "p3.png", "p4.png"]);
  assert.deepEqual(plan.frames, [0, 1, 2, 3].map((i) => ({ image: i, zoom: 1 })));
});

test("golden: a motion print at 1200 ppi and 100 LPI puts frames 1 to 4 in 3 px strips, in order", async () => {
  const plan = planFrames("motion", { frames: ["10", "20", "30", "40"] });
  const frames = plan.frames.map((f) => {
    if (!("image" in f)) throw new Error("motion frames are pictures");
    return solid(24, 2, Number(plan.images[f.image]));
  });
  const rows: number[] = [];
  await interlace(frames, { writeRows: (_y, r) => void rows.push(...r) }, { lensPx: pxPerLens(1200, 100) });
  const lens = [10, 10, 10, 20, 20, 20, 30, 30, 30, 40, 40, 40];
  assert.deepEqual(rows, [...lens, ...lens, ...lens, ...lens]);
});

test("motion refuses the wrong number of frames or --a/--b", () => {
  assert.throws(() => planFrames("motion", { frames: ["1", "2", "3"] }), /exactly 4/);
  assert.throws(() => planFrames("motion", { frames: ["1", "2", "3", "4", "5"] }), /exactly 4/);
  assert.throws(() => planFrames("motion", { a: "a.png", b: "b.png" }), /--frame four times/);
  assert.throws(() => planFrames("flip", { a: "a.png", b: "b.png", frames: ["1"] }), /only for motion/);
});

test("the older effects plan the same frames as before", () => {
  assert.deepEqual(planFrames("flip", {}), { images: [], frames: [{ image: 0, zoom: 1 }, { image: 1, zoom: 1 }] });
  assert.deepEqual(
    planFrames("morph", { a: "a", b: "b" }).frames.map((f) => ("t" in f ? f.t : f.image)),
    [0, 1 / 3, 2 / 3, 1],
  );
  assert.deepEqual(
    planFrames("zoom", { a: "a" }).frames.map((f) => ("zoom" in f ? f.zoom : 0)),
    [1, 1.1, 1.2, 1.3],
  );
  assert.throws(() => planFrames("flip", { a: "a" }), /both --a and --b/);
  assert.throws(() => planFrames("zoom", { a: "a", b: "b" }), /--a only/);
  assert.throws(() => planFrames("spin", {}), /--effect must be/);
});
