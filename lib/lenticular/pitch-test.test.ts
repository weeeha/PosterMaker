import { test } from "node:test";
import assert from "node:assert/strict";
import { pitchTestLayout, stripeRow } from "./pitch-test.ts";
import { bandSpacingIn, pxPerLens } from "./pitch.ts";

// A 44 x 34 cm lens sheet.
const SHEET_LONG_IN = 44 / 2.54;
const SHEET_SHORT_IN = 34 / 2.54;

for (const orientation of ["landscape", "portrait"] as const) {
  test(`${orientation} page fits under an uncut 44 x 34 cm sheet`, () => {
    const l = pitchTestLayout({ nominalLpi: 100, orientation });
    const [maxW, maxH] = orientation === "landscape" ? [SHEET_LONG_IN, SHEET_SHORT_IN] : [SHEET_SHORT_IN, SHEET_LONG_IN];
    assert.ok(l.widthIn <= maxW, `${l.widthIn} in wide > ${maxW}`);
    assert.ok(l.heightIn <= maxH, `${l.heightIn} in tall > ${maxH}`);
    assert.equal(l.widthPx, Math.round(l.widthIn * 1200));
    assert.equal(l.rows.length, 21);
  });

  test(`${orientation} rows are long enough to show a 0.1 LPI error`, () => {
    const l = pitchTestLayout({ nominalLpi: 100, orientation });
    const rowIn = l.stripes.width / l.ppi;
    // At least one full band must fit, or a 0.1 LPI miss looks uniform too.
    assert.ok(rowIn >= bandSpacingIn(100, 99.9), `rows are ${rowIn} in`);
  });
}

test("rows do not overlap and stay inside the page", () => {
  const l = pitchTestLayout({ nominalLpi: 100 });
  for (let i = 1; i < l.rows.length; i++) {
    assert.ok(l.rows[i].y >= l.rows[i - 1].y + l.rows[i - 1].height, `row ${i} overlaps row ${i - 1}`);
  }
  const last = l.rows[l.rows.length - 1];
  assert.ok(last.y + last.height <= l.heightPx);
  assert.ok(l.stripes.x + l.stripes.width <= l.widthPx);
  assert.ok(l.rows[0].y >= l.ruler.y + l.ruler.height, "first row overlaps the ruler");
  assert.equal(l.rows.filter((r) => r.isNominal).length, 1);
});

test("too many rows for the sheet is refused", () => {
  assert.throws(() => pitchTestLayout({ nominalLpi: 100, spanLpi: 2, stepLpi: 0.05 }), RangeError);
});

test("stripe row starts on a lens edge with frame 0 (black)", () => {
  const row = stripeRow(48, pxPerLens(1200, 100));
  assert.deepEqual([...row.slice(0, 12)], [0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255]);
  assert.deepEqual([...row.slice(36, 48)], [0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255]);
});

test("letter page fits a US Letter sheet inside the printer's margins", () => {
  const l = pitchTestLayout({ nominalLpi: 100, paper: "letter" });
  assert.equal(l.paper, "letter");
  assert.ok(l.widthIn <= 8.0 && l.heightIn <= 10.0, `${l.widthIn} x ${l.heightIn} in`);
  assert.equal(l.rows.length, 15, "default Letter ladder is 99.3 to 100.7");
  assert.equal(l.rows[0].lpi, 99.3);
  assert.equal(l.rows[14].lpi, 100.7);
  // The ruler and the stripes stay on the page.
  assert.ok(l.ruler.x + l.ruler.width <= l.widthPx, "ruler runs off the page");
  assert.ok(l.stripes.x + l.stripes.width <= l.widthPx);
  const last = l.rows[l.rows.length - 1];
  assert.ok(last.y + last.height <= l.heightPx);
  // A 0.1 LPI miss must still show most of a band (a clear dark-to-light ramp).
  const rowIn = l.stripes.width / l.ppi;
  assert.ok(rowIn / bandSpacingIn(100, 99.9) >= 0.65, `rows are ${rowIn} in`);
});

test("letter page refuses the full 21-row ladder", () => {
  assert.throws(() => pitchTestLayout({ nominalLpi: 100, paper: "letter", spanLpi: 1 }), RangeError);
});
