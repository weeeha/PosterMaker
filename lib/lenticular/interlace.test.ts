import { test } from "node:test";
import assert from "node:assert/strict";
import { blendRowSource, columnFrameMap, interlace, type RowSink, type RowSource } from "./interlace.ts";
import { frameIndexForColumn, pxPerLens } from "./pitch.ts";

/** In-memory frame whose pixel (x, y, c) is `pixel(x, y, c)`. Counts reads. */
function memorySource(
  width: number,
  height: number,
  channels: number,
  pixel: (x: number, y: number, c: number) => number,
): RowSource & { reads: number[] } {
  const reads: number[] = [];
  return {
    width,
    height,
    channels,
    reads,
    async readRows(y0, count) {
      reads.push(y0);
      const out = new Uint8Array(width * channels * count);
      for (let r = 0; r < count; r++)
        for (let x = 0; x < width; x++)
          for (let c = 0; c < channels; c++) out[(r * width + x) * channels + c] = pixel(x, y0 + r, c) & 255;
      return out;
    },
  };
}

function memorySink(width: number, height: number, channels: number): RowSink & { data: Uint8Array; starts: number[] } {
  const data = new Uint8Array(width * height * channels);
  const starts: number[] = [];
  return {
    data,
    starts,
    writeRows(y0, rows) {
      starts.push(y0);
      data.set(rows, y0 * width * channels);
    },
  };
}

test("golden: two 8 x 2 solid frames at 4 px per lens", async () => {
  const a = memorySource(8, 2, 1, () => 10);
  const b = memorySource(8, 2, 1, () => 200);
  const sink = memorySink(8, 2, 1);
  await interlace([a, b], sink, { lensPx: 4 });
  const row = [10, 10, 200, 200, 10, 10, 200, 200];
  assert.deepEqual([...sink.data], [...row, ...row]);
});

test("each output pixel comes from the same x and y of its frame, every channel", async () => {
  const [w, h, ch] = [50, 7, 3];
  // Frame f encodes its own index and the pixel position, so a wrong gather shows.
  const frames = [0, 1, 2].map((f) => memorySource(w, h, ch, (x, y, c) => [f, x, y][c]));
  const sink = memorySink(w, h, ch);
  const lensPx = 9.3;
  await interlace(frames, sink, { lensPx, bandRows: 3 });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * ch;
      assert.deepEqual([...sink.data.subarray(i, i + ch)], [frameIndexForColumn(x, lensPx, 3), x, y], `pixel ${x},${y}`);
    }
});

test("streams in bands, in order, reading each band once per frame", async () => {
  const a = memorySource(12, 5, 1, () => 0);
  const b = memorySource(12, 5, 1, () => 255);
  const sink = memorySink(12, 5, 1);
  await interlace([a, b], sink, { lensPx: 6, bandRows: 2 });
  assert.deepEqual(sink.starts, [0, 2, 4]);
  assert.deepEqual(a.reads, [0, 2, 4]);
  assert.deepEqual(b.reads, [0, 2, 4]);
});

test("column map at a fractional pitch matches the pitch math to the last column", () => {
  const lensPx = pxPerLens(1200, 99.7);
  const map = columnFrameMap(9360, lensPx, 2);
  for (const x of [0, 1, 5, 6, 7, 4679, 9358, 9359]) {
    assert.equal(map[x], frameIndexForColumn(x, lensPx, 2), `column ${x}`);
  }
  let mismatches = 0;
  for (let x = 0; x < 9360; x++) if (map[x] !== frameIndexForColumn(x, lensPx, 2)) mismatches++;
  assert.equal(mismatches, 0);
});

test("blendRowSource mixes two frames by t, rounding each channel", async () => {
  const a = memorySource(4, 2, 3, () => 0);
  const b = memorySource(4, 2, 3, (x) => x * 60);
  assert.deepEqual([...(await blendRowSource(a, b, 0).readRows(0, 1))], [...(await a.readRows(0, 1))]);
  assert.deepEqual([...(await blendRowSource(a, b, 1).readRows(1, 1))], [...(await b.readRows(1, 1))]);
  const third = await blendRowSource(a, b, 1 / 3).readRows(0, 1);
  assert.deepEqual([...third], [0, 0, 0, 20, 20, 20, 40, 40, 40, 60, 60, 60]);
  assert.throws(() => blendRowSource(a, b, 1.5), RangeError);
  assert.throws(() => blendRowSource(a, memorySource(5, 2, 3, () => 0), 0.5), RangeError);
});

test("refuses frames that do not match, too few frames, or frames thinner than 2 px", async () => {
  const sink = memorySink(8, 2, 1);
  const a = memorySource(8, 2, 1, () => 0);
  await assert.rejects(interlace([a], sink, { lensPx: 4 }), RangeError);
  await assert.rejects(interlace([a, memorySource(9, 2, 1, () => 0)], sink, { lensPx: 4 }), RangeError);
  await assert.rejects(interlace([a, memorySource(8, 2, 3, () => 0)], sink, { lensPx: 4 }), RangeError);
  await assert.rejects(interlace([a, a, a], sink, { lensPx: 5 }), RangeError); // 1.67 px per frame
});
