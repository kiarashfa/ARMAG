/**
 * The decisions behind a swipe, with no DOM in sight, so that they can be tested under
 * `node --test`: whether a slow drag snaps back while a flick of the same length carries on is a
 * calculation, and a calculation inside a component can only be checked by driving a browser.
 *
 * The projection and resistance formulae are those of Apple's *Designing Fluid Interfaces* sample
 * code.
 */

/**
 * How much further a flick would travel, given its release velocity: the exponential-decay form,
 * not the textbook `v² / 2a`, which under-projects fast flicks badly.
 *
 * @param velocity px/s at release
 * @param decelerationRate 0.998 is normal scroll feel; 0.99 is snappier
 */
export function project(velocity: number, decelerationRate = 0.998): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

/**
 * Progressive resistance past a boundary: the further past the edge, the less the content follows.
 *
 * @param overshoot px dragged beyond the boundary
 * @param dimension the viewport dimension being dragged along
 */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  if (dimension <= 0) return 0;
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/**
 * Clamps a raw drag position, rubber-banding outside the valid range.
 *
 * @param raw where 1:1 tracking would put the track
 * @param min most-negative valid offset (the last slide)
 * @param max least-negative valid offset (the first slide, normally 0)
 */
export function clampWithRubberband(
  raw: number,
  min: number,
  max: number,
  dimension: number,
): number {
  if (raw > max) return max + rubberband(raw - max, dimension);
  if (raw < min) return min - rubberband(min - raw, dimension);
  return raw;
}

/**
 * Which slide a released gesture should land on, chosen from where it is going rather than from
 * where the finger happened to lift.
 */
export function snapTarget(
  offset: number,
  velocity: number,
  slideWidth: number,
  slideCount: number,
  decelerationRate = 0.998,
): number {
  if (slideWidth <= 0 || slideCount <= 0) return 0;
  const projected = offset + project(velocity, decelerationRate);
  const index = Math.round(-projected / slideWidth);
  return Math.max(0, Math.min(slideCount - 1, index));
}

/** Velocity in px/s, averaged over a short position history: one frame's delta is too noisy. */
export function velocityFrom(samples: { x: number; t: number }[]): number {
  if (samples.length < 2) return 0;
  const first = samples[0]!;
  const last = samples[samples.length - 1]!;
  const elapsed = last.t - first.t;
  if (elapsed <= 0) return 0;
  return ((last.x - first.x) / elapsed) * 1000;
}

/**
 * Which way a press is being dragged, or `null` while it could still be a click.
 *
 * @param slop px of movement a click is allowed
 */
export function dragAxis(dx: number, dy: number, slop = 10): 'x' | 'y' | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < slop) return null;
  return Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
}

/**
 * Whether a released downward drag should close a viewer: a long pull, or a shorter flick. Heading
 * back up at release means the reader changed their mind.
 *
 * @param distance px below where the drag started
 * @param velocity px/s at release, positive downwards
 */
export function dismisses(distance: number, velocity: number): boolean {
  if (velocity < -200) return false;
  return distance > 120 || (distance > 40 && velocity > 500);
}

/** The area an `object-fit: contain` picture actually paints inside its element box. */
export function containedRect(
  box: { left: number; top: number; width: number; height: number },
  naturalWidth: number,
  naturalHeight: number,
): { left: number; top: number; width: number; height: number } {
  if (naturalWidth <= 0 || naturalHeight <= 0) return box;
  const scale = Math.min(box.width / naturalWidth, box.height / naturalHeight);
  const width = naturalWidth * scale;
  const height = naturalHeight * scale;
  return {
    left: box.left + (box.width - width) / 2,
    top: box.top + (box.height - height) / 2,
    width,
    height,
  };
}
