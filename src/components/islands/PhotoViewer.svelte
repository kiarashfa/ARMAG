<script lang="ts">
  /**
   * The full-screen photo viewer behind a gallery. The thumbnails are server-rendered links with
   * their own credit and caption; this takes the click on them and shows the same photographs in
   * a native modal `<dialog>`, which brings the focus trap, Escape and the inert page with it.
   * Without JavaScript the links still open the pictures.
   *
   * One press on the photo area ends as a click, a sideways swipe to the next photograph or, by
   * touch or pen, a downward swipe that closes. The pointer is captured only once the press has
   * moved far enough to be a drag: capturing on press would take the click away from whatever was
   * pressed.
   */
  import { flushSync } from 'svelte';
  import type { ViewerPhoto } from '../../lib/content/photo.ts';
  import {
    clampWithRubberband,
    containedRect,
    dismisses,
    dragAxis,
    snapTarget,
    velocityFrom,
  } from '../../lib/motion/gesture.ts';

  let { gallery, photos }: { gallery: string; photos: ViewerPhoto[] } = $props();

  let dialog = $state<HTMLDialogElement | null>(null);
  let stage = $state<HTMLDivElement | null>(null);
  let track = $state<HTMLDivElement | null>(null);
  let layout = $state<HTMLDivElement | null>(null);
  let index = $state(0);
  let rendered = $state(false);
  let dragging = $state(false);
  let reduceMotion = $state(false);
  let isFullscreen = $state(false);
  let canFullscreen = $state(false);

  const count = $derived(photos.length);
  const current = $derived(photos[index]);
  const multiple = $derived(count > 1);

  /** The thumbnail that opened the viewer; focus goes back to it. */
  let trigger: HTMLElement | null = null;
  let pageOverflow = '';

  // --- the spring the track settles with ------------------------------------
  const RESPONSE = 0.4;
  const DAMPING = 0.95;

  let width = 0;
  let offset = 0;
  let velocity = 0;
  let target = 0;
  let frame = 0;
  let lastTime = 0;

  function place(x: number) {
    offset = x;
    if (track) track.style.transform = `translate3d(${x}px, 0, 0)`;
  }

  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  function tick(now: number) {
    const dt = Math.max(0, Math.min((now - lastTime) / 1000, 1 / 30));
    lastTime = now;
    const omega = (2 * Math.PI) / RESPONSE;
    velocity += (-omega * omega * (offset - target) - 2 * DAMPING * omega * velocity) * dt;
    place(offset + velocity * dt);

    if (Math.abs(offset - target) < 0.4 && Math.abs(velocity) < 8) {
      velocity = 0;
      frame = 0;
      place(target);
      return;
    }
    frame = requestAnimationFrame(tick);
  }

  function springTo(next: number, initialVelocity = 0) {
    stop();
    target = next;
    if (reduceMotion) {
      velocity = 0;
      place(next);
      return;
    }
    velocity = initialVelocity;
    lastTime = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function goTo(next: number, initialVelocity = 0) {
    index = Math.max(0, Math.min(count - 1, next));
    springTo(-index * width, initialVelocity);
  }

  /** Puts the current photograph in place at once, after a change of width. */
  function settle() {
    // `clientWidth`, not the bounding box: the dialog is still scaled down while it opens.
    const measured = stage?.clientWidth ?? 0;
    if (!measured || measured === width) return;
    width = measured;
    stop();
    place(-index * width);
  }

  function watchStage(node: HTMLElement) {
    const observer = new ResizeObserver(settle);
    observer.observe(node);
    return () => observer.disconnect();
  }

  // --- opening and closing --------------------------------------------------
  function openAt(next: number, from: HTMLElement) {
    if (!dialog) return;
    trigger = from;
    flushSync(() => {
      index = next;
      rendered = true;
    });
    pageOverflow = document.documentElement.style.overflow;
    // showModal() does not stop the page behind it from scrolling.
    document.documentElement.style.overflow = 'hidden';
    dialog.showModal();
    endPress();
    dropStage(0, false);
    width = 0;
    settle();
  }

  function close() {
    dialog?.close();
  }

  function onClose() {
    if (document.fullscreenElement) void document.exitFullscreen();
    stop();
    endPress();
    document.documentElement.style.overflow = pageOverflow;
    trigger?.focus({ preventScroll: true });
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      // Not the dialog itself: browsers refuse to make a <dialog> full screen.
      else await layout?.requestFullscreen();
    } catch {
      // A browser or a permissions policy may refuse; the viewer already fills the window.
    }
  }

  // --- the gesture ----------------------------------------------------------
  interface Press {
    id: number;
    type: string;
    x: number;
    y: number;
    offset: number;
    index: number;
    onBackdrop: boolean;
    axis: 'x' | 'y' | null;
    samples: { x: number; y: number; t: number }[];
  }
  let press: Press | null = null;
  /** The last gesture changed photograph, so the click that may follow it is not a press. */
  let swiped = false;

  /** Whether the pointer is on the dark area rather than on a photograph. */
  function isOnBackdrop(event: PointerEvent) {
    // `object-fit: contain` can letterbox inside the <img> box, so test the painted picture.
    return ![...(track?.querySelectorAll('img') ?? [])].some((photo) => {
      const box = containedRect(
        photo.getBoundingClientRect(),
        photo.naturalWidth,
        photo.naturalHeight,
      );
      return (
        event.clientX >= box.left &&
        event.clientX <= box.left + box.width &&
        event.clientY >= box.top &&
        event.clientY <= box.top + box.height
      );
    });
  }

  /** Moves the photo area down with a closing swipe, or back. */
  function dropStage(distance: number, animate: boolean) {
    if (!stage) return;
    stage.style.transition = animate && !reduceMotion ? 'transform 200ms ease-out' : 'none';
    stage.style.transform = distance ? `translate3d(0, ${distance}px, 0)` : '';
  }

  function endPress() {
    press = null;
    dragging = false;
  }

  function cancelPress() {
    if (!press) return;
    endPress();
    dropStage(0, true);
    springTo(-index * width);
  }

  function onPointerDown(event: PointerEvent) {
    // A second finger is a pinch, not a swipe.
    if (!event.isPrimary) return cancelPress();
    if (event.button !== 0) return;
    swiped = false;
    // A mouse on a button is only ever a click; a finger there may be starting a swipe.
    if (event.pointerType === 'mouse' && (event.target as Element).closest('button')) return;
    stop();
    velocity = 0;
    dragging = true;
    press = {
      id: event.pointerId,
      type: event.pointerType,
      x: event.clientX,
      y: event.clientY,
      offset,
      index,
      onBackdrop: isOnBackdrop(event),
      axis: null,
      samples: [{ x: event.clientX, y: event.clientY, t: event.timeStamp }],
    };
  }

  function onPointerMove(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    // Released outside the photo area before the drag started.
    if (press.type === 'mouse' && !(event.buttons & 1)) return cancelPress();
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.axis) {
      press.axis = dragAxis(dx, dy);
      if (!press.axis) return;
      try {
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      } catch {
        // The drag is still tracked inside the element without capture.
      }
    }
    press.samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
    if (press.samples.length > 6) press.samples.shift();

    // With reduced motion nothing follows the finger; the release still counts.
    if (reduceMotion) return;
    if (press.axis === 'x') {
      if (multiple) place(clampWithRubberband(press.offset + dx, -(count - 1) * width, 0, width));
    } else if (press.type !== 'mouse') {
      dropStage(Math.max(0, dy), false);
    }
  }

  function onPointerUp(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    const released = press;
    endPress();

    if (!released.axis) {
      springTo(-index * width);
      if (released.type === 'mouse' && released.onBackdrop && isOnBackdrop(event)) close();
      return;
    }

    released.samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
    // Only the last moments count, so a finger that stops before lifting is not a flick.
    const recent = released.samples.filter((sample) => event.timeStamp - sample.t <= 100);

    if (released.axis === 'x') {
      const speed = velocityFrom(recent);
      const landing = snapTarget(released.offset + event.clientX - released.x, speed, width, count);
      // One photograph per swipe, however hard the flick.
      goTo(Math.max(released.index - 1, Math.min(released.index + 1, landing)), speed);
      swiped = index !== released.index;
      return;
    }

    springTo(-index * width);
    const speed = velocityFrom(recent.map((sample) => ({ x: sample.y, t: sample.t })));
    if (released.type !== 'mouse' && dismisses(event.clientY - released.y, speed)) close();
    else dropStage(0, true);
  }

  /** A short flick from an arrow is also a tap to the browser. A key press has no `detail`. */
  function onClickCapture(event: MouseEvent) {
    if (!swiped || event.detail === 0) return;
    swiped = false;
    event.stopPropagation();
  }

  function onKeyDown(event: KeyboardEvent) {
    // Escape is the dialog's own. A modified arrow is the browser's (Alt+Left goes back).
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    goTo(next);
  }

  // --- wiring ---------------------------------------------------------------
  $effect(() => {
    const thumbnails = document.getElementById(gallery);

    function onThumbnail(event: MouseEvent) {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-photo]');
      // A modified click (new tab, download) does what the reader asked of a link.
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openAt(Number(link.dataset.photo), link);
    }

    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => (reduceMotion = query.matches);
    const onFullscreen = () => (isFullscreen = Boolean(document.fullscreenElement));

    onMotion();
    canFullscreen = document.fullscreenEnabled;
    query.addEventListener('change', onMotion);
    document.addEventListener('fullscreenchange', onFullscreen);
    thumbnails?.addEventListener('click', onThumbnail);
    thumbnails?.setAttribute('data-viewer', '');

    return () => {
      query.removeEventListener('change', onMotion);
      document.removeEventListener('fullscreenchange', onFullscreen);
      thumbnails?.removeEventListener('click', onThumbnail);
      thumbnails?.removeAttribute('data-viewer');
      stop();
    };
  });
</script>

{#snippet icon(path: string, size = 18)}
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path d={path} />
  </svg>
{/snippet}

<dialog
  bind:this={dialog}
  class="viewer"
  aria-label="Photo viewer"
  onclose={onClose}
  onkeydown={onKeyDown}
  data-testid="photo-viewer"
  data-pagefind-ignore
>
  {#if rendered && current}
    <div bind:this={layout} class="layout">
      <div class="bar">
        <p class="counter type-data" aria-live="polite" data-testid="viewer-counter">
          {index + 1} / {count}
        </p>
        <div class="tools">
          {#if canFullscreen}
            <button
              type="button"
              class="tool"
              onclick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
            >
              {@render icon(
                isFullscreen
                  ? 'M9 3v4a2 2 0 0 1-2 2H3M21 9h-4a2 2 0 0 1-2-2V3M3 15h4a2 2 0 0 1 2 2v4M15 21v-4a2 2 0 0 1 2-2h4'
                  : 'M3 9V5a2 2 0 0 1 2-2h4M21 9V5a2 2 0 0 0-2-2h-4M3 15v4a2 2 0 0 0 2 2h4M21 15v4a2 2 0 0 1-2 2h-4',
              )}
            </button>
          {/if}
          <button type="button" class="tool" onclick={close} aria-label="Close photo viewer">
            {@render icon('M18 6 6 18M6 6l12 12')}
          </button>
        </div>
      </div>

      <!-- The gesture handlers sit around the arrows too, so that a swipe may start on one.
           Keyboard readers have the arrow keys, Escape and the buttons for the same actions. -->
      <div
        role="presentation"
        class="area"
        class:grabbable={multiple && !reduceMotion}
        class:dragging
        onpointerdown={onPointerDown}
        onpointermove={onPointerMove}
        onpointerup={onPointerUp}
        onpointercancel={cancelPress}
        onclickcapture={onClickCapture}
        data-testid="viewer-area"
      >
        <div bind:this={stage} class="stage" {@attach watchStage}>
          <div bind:this={track} class="track">
            {#each photos as photo, i (photo.src)}
              <div class="slide" aria-hidden={i !== index}>
                <img
                  src={photo.src}
                  srcset={photo.srcset}
                  sizes="100vw"
                  alt={photo.alt}
                  width={photo.width}
                  height={photo.height}
                  style:--w={photo.width}
                  style:--h={photo.height}
                  class:sized={photo.width && photo.height}
                  draggable="false"
                  loading={Math.abs(i - index) <= 1 ? 'eager' : 'lazy'}
                  decoding="async"
                />
              </div>
            {/each}
          </div>
        </div>

        {#if multiple}
          <button
            type="button"
            class="arrow previous"
            onclick={() => goTo(index - 1)}
            aria-disabled={index === 0}
            aria-label="Previous photo"
          >
            {@render icon('m15 18-6-6 6-6', 22)}
          </button>
          <button
            type="button"
            class="arrow next"
            onclick={() => goTo(index + 1)}
            aria-disabled={index === count - 1}
            aria-label="Next photo"
          >
            {@render icon('m9 18 6-6-6-6', 22)}
          </button>
        {/if}
      </div>

      <div class="about type-data" data-testid="viewer-about">
        {#if current.caption}
          <p class="caption">{current.caption}</p>
        {/if}
        <p class="credit">
          {#if current.title}<span>{current.title}</span> ·
          {/if}
          {#if current.author}
            <span
              >{current.author}{current.attributionRequired ? ' (attribution required)' : ''}</span
            > ·
          {/if}
          {#if current.licenseUrl}
            <a href={current.licenseUrl} rel="nofollow noopener">{current.license}</a>
          {:else}
            <span>{current.license}</span>
          {/if}
          {#if current.sourceUrl}
            · <a href={current.sourceUrl} rel="nofollow noopener">Source</a>
          {/if}
          {#if current.book}
            · <span>{current.book}</span>
          {/if}
        </p>
        {#if current.licenseNote}
          <p class="note">{current.licenseNote}</p>
        {/if}
      </div>

      {#if multiple}
        <div class="strip">
          <ol>
            {#each photos as photo, i (photo.src)}
              <li>
                <button
                  type="button"
                  onclick={() => goTo(i)}
                  aria-label={`Show photo ${i + 1}`}
                  aria-current={i === index ? 'true' : undefined}
                >
                  <img src={photo.src} srcset={photo.srcset} sizes="3rem" alt="" loading="lazy" />
                </button>
              </li>
            {/each}
          </ol>
        </div>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  /*
   * The viewer is dark in both themes, so its colours are its own rather than theme tokens. A
   * photograph is shown on a white plate, as a logo is: line drawings on a transparent ground
   * are black and would vanish.
   */
  .viewer {
    width: 100vw;
    max-width: 100vw;
    height: 100dvh;
    max-height: 100dvh;
    margin: 0;
    padding: 0;
    border: 0;
    overflow: hidden;
    color-scheme: dark;
    background: rgb(9 11 14);
    color: rgb(255 255 255);
    touch-action: none;
    opacity: 0;
    transition:
      opacity 180ms var(--ease-out-strong),
      overlay 180ms allow-discrete,
      display 180ms allow-discrete;
  }
  .viewer[open] {
    opacity: 1;
  }
  /* While it fades out it is no longer modal, and must not catch the next tap. */
  .viewer:not([open]) {
    pointer-events: none;
  }
  @starting-style {
    .viewer[open] {
      opacity: 0;
    }
  }
  .viewer::backdrop {
    background: rgb(0 0 0 / 0.7);
  }
  .viewer :focus-visible {
    outline: 2px solid rgb(255 255 255);
    outline-offset: 2px;
  }

  .layout {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    background: rgb(9 11 14);
  }
  .bar {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.75rem 1rem;
  }
  .counter {
    font-size: 0.875rem;
    color: rgb(255 255 255 / 0.75);
  }
  .tools {
    display: flex;
    gap: 0.5rem;
  }
  .tool,
  .arrow {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 9999px;
    border: 1px solid rgb(255 255 255 / 0.2);
    color: rgb(255 255 255);
    cursor: pointer;
  }
  .tool {
    width: 2.5rem;
    height: 2.5rem;
    background: rgb(255 255 255 / 0.08);
  }
  .tool:hover {
    background: rgb(255 255 255 / 0.18);
  }

  .area {
    position: relative;
    flex: 1;
    min-height: 0;
    touch-action: none;
    user-select: none;
  }
  .grabbable {
    cursor: grab;
  }
  .dragging {
    cursor: grabbing;
  }
  .stage {
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  .track {
    display: flex;
    height: 100%;
    will-change: transform;
  }
  .slide {
    display: flex;
    flex: 0 0 100%;
    align-items: center;
    justify-content: center;
    min-width: 0;
    padding: 0 1rem;
    container-type: size;
  }
  .slide img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    background: rgb(255 255 255);
    -webkit-touch-callout: none;
  }
  /* The box is exactly the picture, never larger than the file, and held before it loads. */
  .slide img.sized {
    width: min(100cqw, var(--w) * 1px, 100cqh * var(--w) / var(--h));
    height: auto;
    aspect-ratio: var(--w) / var(--h);
  }

  .arrow {
    position: absolute;
    top: 50%;
    width: 2.75rem;
    height: 2.75rem;
    margin-top: -1.375rem;
    background: rgb(0 0 0 / 0.55);
  }
  .arrow:hover:not([aria-disabled='true']) {
    background: rgb(0 0 0 / 0.8);
  }
  .arrow[aria-disabled='true'] {
    opacity: 0.3;
    cursor: default;
  }
  .previous {
    left: 0.5rem;
  }
  .next {
    right: 0.5rem;
  }

  .about {
    flex: none;
    box-sizing: content-box;
    width: min(48rem, 100% - 2rem);
    max-height: 30dvh;
    margin: 0 auto;
    padding: 0.75rem 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
    font-size: 0.75rem;
  }
  .caption {
    margin-bottom: 0.375rem;
    font-size: 0.875rem;
    color: rgb(255 255 255 / 0.9);
  }
  .credit {
    color: rgb(255 255 255 / 0.7);
  }
  .credit a {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .note {
    margin-top: 0.25rem;
    color: rgb(255 255 255 / 0.55);
  }

  .strip {
    flex: none;
    padding: 0.25rem 1rem 0.75rem;
    overflow-x: auto;
    overscroll-behavior: contain;
    touch-action: pan-x;
  }
  .strip ol {
    display: flex;
    gap: 0.5rem;
    width: max-content;
    margin: 0 auto;
    padding: 2px;
  }
  .strip button {
    display: block;
    width: 3rem;
    height: 3rem;
    overflow: hidden;
    border-radius: 0.25rem;
    border: 1px solid rgb(255 255 255 / 0.25);
    opacity: 0.5;
    cursor: pointer;
  }
  .strip button[aria-current='true'] {
    border-color: rgb(255 255 255);
    opacity: 1;
  }
  .strip img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    background: rgb(255 255 255);
  }

  /* A phone on its side: the text and the strip give the photograph their room. */
  @media (max-height: 500px) {
    .bar {
      padding-block: 0.375rem;
    }
    .about {
      max-height: 20dvh;
      padding: 0.375rem 0;
    }
    .strip {
      padding-bottom: 0.375rem;
    }
    .strip button {
      width: 2.25rem;
      height: 2.25rem;
    }
  }
</style>
