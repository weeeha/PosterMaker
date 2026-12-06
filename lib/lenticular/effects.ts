/**
 * Which frames each flip-script effect builds, and from which pictures. No
 * image library here; `scripts/lenticular-flip.ts` turns the plan into pixels.
 */

export const EFFECTS = ["flip", "morph", "zoom", "motion"] as const;
export type Effect = (typeof EFFECTS)[number];

/** One frame of the print: a picture (optionally zoomed) or a mix of two pictures, `t` = 0 all the first. */
export type FrameStep =
  | { image: number; zoom: number }
  | { blend: [number, number]; t: number };

export interface FramePlan {
  /** Pictures to load, in order. Empty for the built-in flip test. */
  images: string[];
  /** Frames in print order, frame 0 first. */
  frames: FrameStep[];
}

/** Frames a motion print takes: four is the most a 100 LPI lens holds at 1200 ppi (3 px each). */
export const MOTION_FRAMES = 4;

/**
 * The frame plan for `effect` from the pictures given on the command line.
 * flip: --a then --b, or neither for the built-in test. morph: --a fading into
 * --b over four frames. zoom: --a at 1.0, 1.1, 1.2 and 1.3x. motion: four
 * --frame pictures, kept in the order given.
 */
export function planFrames(effect: string, given: { a?: string; b?: string; frames?: string[] }): FramePlan {
  const { a, b } = given;
  const frames = given.frames ?? [];
  if (!(EFFECTS as readonly string[]).includes(effect)) {
    throw new RangeError(`--effect must be ${EFFECTS.join(", ")} (got ${effect})`);
  }
  if (effect !== "motion" && frames.length) throw new RangeError(`--frame is only for motion; ${effect} takes --a/--b`);
  const image = (i: number, zoom = 1): FrameStep => ({ image: i, zoom });
  switch (effect as Effect) {
    case "flip":
      if ((a === undefined) !== (b === undefined)) throw new RangeError("give both --a and --b, or neither");
      return { images: a === undefined ? [] : [a, b!], frames: [image(0), image(1)] };
    case "morph":
      if (a === undefined || b === undefined) throw new RangeError("morph needs --a and --b");
      return {
        images: [a, b],
        frames: [image(0), { blend: [0, 1], t: 1 / 3 }, { blend: [0, 1], t: 2 / 3 }, image(1)],
      };
    case "zoom":
      if (a === undefined || b !== undefined) throw new RangeError("zoom takes one picture: --a only");
      return { images: [a], frames: [1, 1.1, 1.2, 1.3].map((z) => image(0, z)) };
    case "motion":
      if (a !== undefined || b !== undefined) throw new RangeError("motion takes --frame four times, not --a/--b");
      if (frames.length !== MOTION_FRAMES) {
        throw new RangeError(`motion needs exactly ${MOTION_FRAMES} --frame pictures, in order (got ${frames.length})`);
      }
      return { images: [...frames], frames: frames.map((_, i) => image(i)) };
  }
}
