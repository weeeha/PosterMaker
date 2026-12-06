/**
 * Layered 3D: flat cut-out layers that slide sideways between views, the way
 * old 3D postcards were made. No image library here; `scripts/lenticular-3d.ts`
 * does the pixels.
 *
 * Under a lens the strips are seen mirrored: the strip at the left of a lens
 * is the one a viewer on the right sees. So frame 0 (leftmost in the lens) is
 * the rightmost viewpoint. From further right, a layer behind the paper shifts
 * right and a layer in front of it shifts left; the paper layer stays put.
 */

/**
 * Horizontal shift in px of a layer in each frame, frame 0 first.
 * `depthPx` is the shift between neighbouring views: positive sits behind the
 * paper, negative floats in front, 0 is on the paper. `reverse` swaps the
 * order, for a sheet whose depth reads inside out.
 */
export function layerShifts(frameCount: number, depthPx: number, reverse = false): number[] {
  if (!(Number.isInteger(frameCount) && frameCount >= 2)) throw new RangeError(`need 2 or more views (got ${frameCount})`);
  const mid = (frameCount - 1) / 2;
  return Array.from({ length: frameCount }, (_, i) => {
    const viewpoint = reverse ? i - mid : mid - i; // + is right of centre
    return Math.round(depthPx * viewpoint) + 0; // + 0 turns -0 into 0
  });
}

/**
 * Cuts a flat key colour (e.g. magenta) out of packed RGB pixels and returns
 * RGBA. Pixels within `inner` of the key go clear, beyond `outer` stay solid.
 * In between (the anti-aliased edge) the key's tint is removed: the channels
 * the key is strong in are pulled down to the one it is weak in, so a
 * magenta key leaves no pink fringe. Solid pixels are left alone unless
 * `despillAll` is set: then every pixel loses the key's tint, for photos whose
 * thin parts (trusses, cables) are solid yet tinted by the backdrop.
 */
export function chromaKey(
  rgb: Uint8Array,
  key: [number, number, number],
  { inner = 60, outer = 140, despillAll = false }: { inner?: number; outer?: number; despillAll?: boolean } = {},
): Uint8Array {
  if (rgb.length % 3 !== 0) throw new RangeError("RGB data length must be a multiple of 3");
  const out = new Uint8Array((rgb.length / 3) * 4);
  const lowest = Math.min(...key);
  const strong = [0, 1, 2].filter((c) => key[c] - lowest > 64); // the key's own channels: red and blue for magenta
  const weak = [0, 1, 2].filter((c) => !strong.includes(c)); // the rest: green for magenta, red and blue for green
  for (let p = 0, q = 0; p < rgb.length; p += 3, q += 4) {
    const d = Math.hypot(rgb[p] - key[0], rgb[p + 1] - key[1], rgb[p + 2] - key[2]);
    const a = Math.min(1, Math.max(0, (d - inner) / (outer - inner)));
    // a partly covered pixel is subject and backdrop mixed: take the backdrop's share out first
    const px = [0, 1, 2].map((c) =>
      a > 0 && a < 1 ? Math.min(255, Math.max(0, (rgb[p + c] - (1 - a) * key[c]) / a)) : rgb[p + c],
    );
    if ((a < 1 || despillAll) && strong.length) {
      // spill: the key's channels above every other channel (gold under a green key has none). It is taken
      // down to the others' mean, not their top: green hair edge to red's level reads olive, to the mean warm
      const low = weak.map((c) => px[c]);
      const top = Math.min(...strong.map((c) => px[c]));
      const drop = top - low.reduce((t, v) => t + v, 0) / low.length; // equals the spill when only one channel is low (magenta)
      if (top > Math.max(...low)) for (const c of strong) px[c] -= drop;
    }
    for (let c = 0; c < 3; c++) out[q + c] = Math.round(px[c]);
    out[q + 3] = Math.round(a * 255);
  }
  return out;
}

/**
 * The key colour of a cut-out painted on a flat backdrop: the corner colour
 * that the most other corners agree with (within 60, the keyer's inner
 * radius), the top-left winning a tie. A subject that runs into one corner
 * no longer becomes the key.
 */
export function keyColour(rgb: Uint8Array, width: number, height: number): [number, number, number] {
  const corners = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]].map(([x, y]) => {
    const p = (y * width + x) * 3;
    return [rgb[p], rgb[p + 1], rgb[p + 2]] as [number, number, number];
  });
  const agree = (c: number[]) => corners.filter((o) => Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]) <= 60).length;
  let best = corners[0];
  for (const c of corners) if (agree(c) > agree(best)) best = c;
  return best;
}
