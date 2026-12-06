import { test } from "node:test";
import assert from "node:assert/strict";
import { chromaKey, keyColour, layerShifts } from "./layers.ts";

test("frame 0 is the rightmost view: behind shifts right, in front shifts left", () => {
  assert.deepEqual(layerShifts(4, 10), [15, 5, -5, -15]);
  assert.deepEqual(layerShifts(4, -10), [-15, -5, 5, 15]);
  assert.deepEqual(layerShifts(4, 0), [0, 0, 0, 0]);
  assert.deepEqual(layerShifts(2, 8), [4, -4]);
});

test("reverse swaps the order", () => {
  assert.deepEqual(layerShifts(4, 10, true), [-15, -5, 5, 15]);
  assert.throws(() => layerShifts(1, 10), RangeError);
});

test("chromaKey clears the key, keeps solid colours, takes the pink off edges", () => {
  const key: [number, number, number] = [240, 10, 240];
  // key, blue panel, orange trim, white half-mixed with the key (an anti-aliased edge)
  const rgba = chromaKey(new Uint8Array([240, 10, 240, 20, 40, 200, 240, 130, 30, 248, 133, 248]), key);
  assert.equal(rgba[3], 0);
  assert.deepEqual([...rgba.slice(4, 8)], [20, 40, 200, 255]);
  assert.deepEqual([...rgba.slice(8, 12)], [240, 130, 30, 255]);
  assert.ok(rgba[15] > 0 && rgba[15] < 255, `edge alpha ${rgba[15]}`);
  const [r, g, b] = rgba.slice(12, 15);
  assert.ok(r === g && g === b, `edge keeps no pink: ${[r, g, b]}`);
  assert.ok(g > 133, `the key's share is taken out before despill, so a white edge stays light (got ${g}, plain despill gives 133)`);
});

test("despillAll takes the tint off solid pixels too; colours without it stay", () => {
  const key: [number, number, number] = [255, 0, 255];
  const px = new Uint8Array([200, 150, 200, 240, 30, 40, 200, 170, 60]); // pink-tinted grey truss, red stripe, gold visor
  assert.deepEqual([...chromaKey(px, key).slice(0, 3)], [200, 150, 200], "off by default");
  const out = chromaKey(px, key, { despillAll: true });
  assert.deepEqual([...out.slice(0, 4)], [150, 150, 150, 255]);
  assert.deepEqual([...out.slice(4, 7)], [230, 30, 30], "a red loses only its small blue-over-green excess");
  assert.deepEqual([...out.slice(8, 11)], [200, 170, 60]);
});

test("a green key pulls a green-tinted pixel down to the mean of red and blue, and leaves gold alone", () => {
  const key: [number, number, number] = [23, 243, 14]; // a real sampled green: blue is the lowest channel
  const px = new Uint8Array([200, 150, 60, 120, 200, 60, 90, 120, 160]); // lion gold, green-fringed grass, blue-grey sky
  const out = chromaKey(px, key, { despillAll: true });
  assert.deepEqual([...out.slice(0, 3)], [200, 150, 60], "gold has no green over red: untouched");
  assert.ok(Math.abs(out[5] - (out[4] + out[6]) / 2) <= 1, `the green fringe drops to the mean of red and blue: ${[...out.slice(4, 7)]}`);
  assert.deepEqual([...out.slice(8, 11)], [90, 120, 160], "green under blue is no spill");
});

test("keyColour takes the corner most other corners agree with, top-left on a tie", () => {
  const img = (corners: number[][]) => {
    const w = 3, h = 2, px = new Uint8Array(w * h * 3).fill(128);
    [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].forEach(([x, y], i) => px.set(corners[i], (y * w + x) * 3));
    return { px, w, h };
  };
  const balloon = img([[253, 221, 81], [247, 19, 244], [241, 37, 237], [242, 30, 242]]); // a balloon over the top-left corner
  assert.deepEqual(keyColour(balloon.px, balloon.w, balloon.h), [247, 19, 244]);
  const plain = img([[240, 14, 241], [248, 15, 244], [239, 34, 234], [242, 30, 241]]);
  assert.deepEqual(keyColour(plain.px, plain.w, plain.h), [240, 14, 241], "all agree: top-left, as before");
});

test("a half-covered edge is unmixed from the key first, so gold hair on green stays gold, not olive", () => {
  const key: [number, number, number] = [23, 243, 14];
  const gold = [200, 150, 60];
  const edge = gold.map((c, i) => Math.round((c + key[i]) / 2)); // half hair, half backdrop
  const out = chromaKey(new Uint8Array(edge), key, { despillAll: true });
  assert.ok(out[3] > 64 && out[3] < 192, `partly transparent (alpha ${out[3]})`);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(out[c] - gold[c]) <= 15, `channel ${c}: ${out[c]} vs gold ${gold[c]}`);
});

test("hair mostly over the subject reads warm, not olive: past the ramp it is opaque, so despill alone has to fix it", () => {
  const key: [number, number, number] = [23, 243, 14];
  const hair = [200, 150, 60].map((c, i) => Math.round(0.7 * c + 0.3 * key[i])); // 70% gold hair over green
  const out = chromaKey(new Uint8Array(hair), key, { despillAll: true });
  assert.equal(out[3], 255);
  assert.ok(out[1] < out[0] - 30, `green well under red, so it reads as brown-gold: ${[...out.slice(0, 3)]}`);
});
