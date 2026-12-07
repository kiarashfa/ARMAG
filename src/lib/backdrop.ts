/**
 * The page backdrop: one fixed, full-viewport canvas behind the whole site.
 *
 * Soft smoke drifts upward and leans with the scroll. Fast scrolling throws
 * sparks and warm puffs in from the edges, and a sudden burst of scrolling
 * fires a brief glow along the bottom edge. A vignette keeps the middle of the
 * page calm so text stays readable.
 *
 * Everything runs in a single requestAnimationFrame loop that stops while the
 * tab is hidden. Under `prefers-reduced-motion` nothing moves: one still frame
 * is drawn, and redrawn only when the size or the theme changes. The canvas is
 * transparent, so the page's own surface colour is always the base layer and a
 * visitor without script sees a plain page.
 */

type RGB = readonly [number, number, number];

/** Smoothed scroll position, velocity and the effects' drive values. */
interface Scroll {
  /** Smoothed scrollTop in px. */
  y: number;
  /** Signed velocity in px/s, smoothed. */
  v: number;
  /** Scroll energy, 0..1: speed normalised, fast attack and slow decay. */
  e: number;
  /** Impulse, 0..1, that fires when scrolling suddenly speeds up and decays on its own. */
  spike: number;
  /** Last scroll direction: -1 or +1. */
  dir: number;
}

interface Smoke {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  vr: number;
  age: number;
  life: number;
  a: number;
  spr: number;
  grow: number;
  burst: boolean;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  drag: number;
  age: number;
  life: number;
  w: number;
  ember: boolean;
  ph: number;
}

/**
 * Colours and gains for one theme. Smoke takes the site's slate neutrals (hue
 * 255); fire sits between the handgun amber and the shotgun orange type hues.
 * Dark adds light to the page, so it blends additively; light lays translucent
 * ink onto the paper instead, because adding light to a near-white page shows
 * nothing.
 */
interface Palette {
  /** Pale smoke, dark smoke, warm puff. */
  smoke: [RGB, RGB, RGB];
  smokeGain: number;
  puffGain: number;
  glow: RGB;
  glowBase: number;
  glowEnergy: number;
  glowSpike: number;
  blend: GlobalCompositeOperation;
  streak: (hot: number, u: number) => string;
  ember: (flicker: number, fade: number) => string;
  halo: (fade: number) => string;
  /** The vignette: colour, and its alpha at the middle and at the edge. */
  veil: RGB;
  veilCentre: number;
  veilEdge: number;
}

const DARK: Palette = {
  smoke: [
    [160, 165, 172],
    [100, 106, 114],
    [255, 150, 80],
  ],
  smokeGain: 0.075,
  puffGain: 0.11,
  glow: [255, 120, 40],
  glowBase: 0.02,
  glowEnergy: 0.07,
  glowSpike: 0.15,
  blend: 'lighter',
  streak: (hot, u) => `hsla(${10 + hot * 34},100%,${48 + hot * 30}%,${1 - u * u})`,
  ember: (f, fade) => `rgba(255,${(120 + f * 80) | 0},40,${fade * (0.3 + 0.45 * f)})`,
  halo: (fade) => `rgba(255,90,20,${fade * 0.07})`,
  veil: [0, 0, 0],
  veilCentre: 0,
  veilEdge: 0.5,
};

const LIGHT: Palette = {
  smoke: [
    [96, 104, 116],
    [70, 78, 90],
    [226, 130, 60],
  ],
  smokeGain: 0.12,
  puffGain: 0.2,
  glow: [235, 120, 40],
  glowBase: 0.01,
  glowEnergy: 0.03,
  glowSpike: 0.09,
  blend: 'source-over',
  streak: (hot, u) => `hsla(${14 + hot * 22},85%,${32 + hot * 10}%,${(1 - u * u) * 0.8})`,
  ember: (f, fade) => `rgba(190,${(95 + f * 40) | 0},30,${fade * (0.3 + 0.4 * f)})`,
  halo: (fade) => `rgba(200,100,30,${fade * 0.06})`,
  veil: [251, 252, 253],
  veilCentre: 0,
  veilEdge: 0.55,
};

const TAU = Math.PI * 2;
const rand = Math.random;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

const sprites = new Map<Palette, HTMLCanvasElement[]>();

/** A cloudy blob built from overlapping soft discs, drawn once and reused. */
function smokeSprite(rgb: RGB): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const x = c.getContext('2d');
  if (!x) return c;
  for (let i = 0; i < 28; i++) {
    const a = rand() * TAU;
    const d = rand() * 30;
    const px = 80 + Math.cos(a) * d;
    const py = 80 + Math.sin(a) * d;
    const r = 20 + rand() * 26;
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, rgba(rgb, 0.2));
    g.addColorStop(1, rgba(rgb, 0));
    x.fillStyle = g;
    x.fillRect(0, 0, 160, 160);
  }
  return c;
}

function spritesFor(p: Palette): HTMLCanvasElement[] {
  let set = sprites.get(p);
  if (!set) {
    set = p.smoke.map(smokeSprite);
    sprites.set(p, set);
  }
  return set;
}

export function mountBackdrop(canvas: HTMLCanvasElement): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  const ctx: CanvasRenderingContext2D = context;

  const root = document.documentElement;
  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');

  const s: Scroll = { y: window.scrollY, v: 0, e: 0, spike: 0, dir: 1 };
  let rawLast = window.scrollY;
  let eLast = 0;
  let prevY = s.y;
  let warmup = 0;

  let w = 0;
  let h = 0;
  let dpr = 1;
  let unit = 1;
  let quality = 1;
  let ambientTarget = 40;
  let palette = pick();

  const smoke: Smoke[] = [];
  const sparks: Spark[] = [];
  let sparkCarry = 0;
  let puffCarry = 0;
  let burstCarry = 0;
  let emberCarry = 0;

  let raf = 0;
  let running = false;
  let lastFrame = 0;
  let lastDraw = 0;

  /* The site stamps `data-theme` before first paint; without it dark is the base set. */
  function pick(): Palette {
    return root.dataset.theme === 'light' ? LIGHT : DARK;
  }

  function ambient(x: number, y: number, fresh: boolean): Smoke {
    const z = 0.25 + rand() * 0.75;
    return {
      x,
      y,
      z,
      vx: 0,
      vy: -(5 + rand() * 14) * z,
      r: (110 + rand() * 200) * (0.55 + z * 0.7) * unit,
      rot: rand() * TAU,
      vr: (rand() - 0.5) * 0.08,
      age: fresh ? 0 : rand() * 20,
      life: 16 + rand() * 14,
      a: 0.5 + rand() * 0.5,
      spr: rand() < 0.55 ? 0 : 1,
      grow: 10 * unit,
      burst: false,
    };
  }

  /** A warm puff thrown in from a lower corner toward the middle. */
  function puff(): Smoke {
    const left = rand() < 0.5;
    const x = left ? w * 0.04 : w * 0.96;
    const y = h * (0.9 + rand() * 0.1);
    const tx = w * 0.5 - x;
    return {
      x,
      y,
      z: 0.9,
      vx: tx * (0.25 + rand() * 0.5) + (rand() - 0.5) * 120 * unit,
      vy: -(120 + rand() * 380) * (0.6 + unit * 0.4),
      r: (50 + rand() * 60) * unit,
      rot: rand() * TAU,
      vr: (rand() - 0.5) * 0.3,
      age: 0,
      life: 5 + rand() * 4,
      a: 1,
      spr: 2,
      grow: 70 * unit,
      burst: true,
    };
  }

  function spark(dir: number): Spark {
    const spd = (260 + rand() * 650) * (0.6 + s.e) * (0.6 + unit * 0.4);
    return {
      x: rand() * w,
      y: dir > 0 ? h + 8 : -8,
      vx: (rand() - 0.5) * 320 * unit + s.v * 0.06,
      vy: -dir * spd,
      g: 620,
      drag: 0.9,
      age: 0,
      life: 0.6 + rand() * 0.9,
      w: 0.8 + rand() * 1.2,
      ember: false,
      ph: 0,
    };
  }

  function ember(): Spark {
    return {
      x: rand() * w,
      y: h + 10,
      vx: (rand() - 0.5) * 30,
      vy: -(30 + rand() * 70),
      g: -4,
      drag: 0.1,
      age: 0,
      life: 6 + rand() * 6,
      w: 1 + rand() * 1.4,
      ember: true,
      ph: rand() * TAU,
    };
  }

  /** Keeps the number of ambient clouds at the target without touching puffs. */
  function reseed(): void {
    let have = 0;
    for (const p of smoke) if (!p.burst) have++;
    for (; have < ambientTarget; have++) smoke.push(ambient(rand() * w, rand() * h, false));
    for (let i = smoke.length - 1; i >= 0 && have > ambientTarget; i--) {
      if (!smoke[i].burst) {
        smoke.splice(i, 1);
        have--;
      }
    }
  }

  function fit(): boolean {
    const nw = canvas.clientWidth;
    const nh = canvas.clientHeight;
    const nd = Math.min(window.devicePixelRatio || 1, 1.5);
    if (nw < 1 || nh < 1) return false;
    if (nw === w && nh === h && nd === dpr) return false;
    w = nw;
    h = nh;
    dpr = nd;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const small = w < 640;
    unit = clamp(Math.min(w, 1200) / 1200, 0.5, 1);
    quality = small ? 0.5 : 1;
    ambientTarget = Math.round(clamp((w * h) / 24000, 16, 56) * (small ? 0.7 : 1));
    reseed();
    return true;
  }

  /** Eases the raw scroll position into the smoothed state the effects read. */
  function readScroll(dt: number): void {
    const raw = window.scrollY;
    const inst = dt > 0 ? (raw - rawLast) / dt : 0;
    rawLast = raw;
    s.v += (inst - s.v) * clamp(dt * 9, 0, 1);
    s.y += (raw - s.y) * clamp(dt * 10, 0, 1);
    if (Math.abs(s.v) > 30) s.dir = Math.sign(s.v);
    const target = clamp(Math.abs(s.v) / 2600, 0, 1);
    s.e += (target - s.e) * clamp(dt * (target > s.e ? 14 : 2.2), 0, 1);
    s.spike = Math.max(s.spike - dt * 2.6, clamp((s.e - eLast) * 9, 0, 1));
    eLast = s.e;
    /* A scroll position restored on load is not a burst. */
    if (warmup < 0.5) {
      warmup += dt;
      s.v = 0;
      s.e = 0;
      s.spike = 0;
      eLast = 0;
    }
  }

  /** Advances the particles by `dt` seconds and paints one frame. */
  function paint(dt: number, t: number): void {
    if (!w) return;
    const P = palette;
    const spr = spritesFor(P);
    const dY = s.y - prevY;
    prevY = s.y;
    const dir = s.dir >= 0 ? 1 : -1;
    const smokeCap = Math.round(200 * quality) + ambientTarget;
    const sparkCap = Math.round(400 * quality);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    /* Underglow: breathes with scroll energy, flares on a sudden burst. */
    const glow = P.glowBase + s.e * P.glowEnergy + s.spike * P.glowSpike;
    ctx.globalCompositeOperation = P.blend;
    let g = ctx.createRadialGradient(w / 2, h * 1.08, 0, w / 2, h * 1.08, h * 0.95);
    g.addColorStop(0, rgba(P.glow, glow));
    g.addColorStop(1, rgba(P.glow, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';

    /* Spawn. */
    if (s.spike > 0.08 && smoke.length < smokeCap) {
      puffCarry += 30 * (1 + s.spike * 4) * quality * dt;
      while (puffCarry >= 1) {
        puffCarry--;
        smoke.push(puff());
      }
    }
    sparkCarry += dt * (4 + s.e * 55) * quality;
    while (sparkCarry >= 1) {
      sparkCarry--;
      if (sparks.length < sparkCap) sparks.push(spark(dir));
    }
    if (s.spike > 0.08) {
      burstCarry += 60 * s.spike * 9 * quality * dt;
      while (burstCarry >= 1) {
        burstCarry--;
        if (sparks.length < sparkCap) sparks.push(spark(dir));
      }
    }
    emberCarry += dt * 3 * quality;
    while (emberCarry >= 1) {
      emberCarry--;
      if (sparks.length < sparkCap) sparks.push(ember());
    }

    /* Smoke. */
    for (let i = smoke.length - 1; i >= 0; i--) {
      const p = smoke[i];
      p.age += dt;
      if (p.burst) {
        const k = Math.exp(-dt * 1.1);
        p.vx *= k;
        p.vy *= k;
      } else {
        p.vx += ((s.v * 0.03 + 6) * p.z - p.vx) * clamp(dt * 1.5, 0, 1);
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt - dY * p.z * 0.55;
      p.r += p.grow * dt;
      p.rot += p.vr * dt;
      if (p.age > p.life) {
        if (p.burst) {
          smoke.splice(i, 1);
          continue;
        }
        Object.assign(p, ambient(p.x, p.y, true));
      }
      const m = p.r * 1.1;
      if (p.y < -m) {
        if (p.burst) {
          smoke.splice(i, 1);
          continue;
        }
        p.y = h + m;
        p.x = rand() * w;
      } else if (p.y > h + m * 1.2) {
        if (p.burst) {
          smoke.splice(i, 1);
          continue;
        }
        p.y = -m;
        p.x = rand() * w;
      }
      if (p.x < -m) p.x = w + m;
      else if (p.x > w + m) p.x = -m;
      const u = p.age / p.life;
      const env = Math.pow(Math.sin(Math.PI * u), 0.7);
      const c = Math.cos(p.rot);
      const sn = Math.sin(p.rot);
      ctx.setTransform(c * dpr, sn * dpr, -sn * dpr, c * dpr, p.x * dpr, p.y * dpr);
      if (p.burst) {
        ctx.globalAlpha = clamp(p.a * env * P.puffGain * (1 - u), 0, 1);
        ctx.drawImage(spr[2], -p.r, -p.r, p.r * 2, p.r * 2);
        ctx.globalAlpha = clamp(p.a * env * P.puffGain * 0.9 * u, 0, 1);
        ctx.drawImage(spr[0], -p.r, -p.r, p.r * 2, p.r * 2);
      } else {
        ctx.globalAlpha = clamp(p.a * env * (0.22 + 0.5 * p.z) * P.smokeGain, 0, 1);
        ctx.drawImage(spr[p.spr], -p.r, -p.r, p.r * 2, p.r * 2);
      }
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    /* Sparks and embers. */
    ctx.globalCompositeOperation = P.blend;
    ctx.lineCap = 'round';
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.age += dt;
      if (p.age > p.life) {
        sparks.splice(i, 1);
        continue;
      }
      p.vx *= Math.exp(-dt * p.drag);
      p.vy = p.vy * Math.exp(-dt * p.drag) + p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt - dY * 0.35;
      const u = p.age / p.life;
      if (p.ember) {
        const f = 0.5 + 0.5 * Math.sin(t * 6 + p.ph);
        ctx.fillStyle = P.ember(f, 1 - u);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.w, 0, TAU);
        ctx.fill();
        ctx.fillStyle = P.halo(1 - u);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.w * 5, 0, TAU);
        ctx.fill();
      } else {
        ctx.strokeStyle = P.streak(1 - Math.sqrt(u), u);
        ctx.lineWidth = p.w * (1 - u * 0.6);
        const tail = Math.min(dt, 0.03) * 1.2 || 0.02;
        ctx.beginPath();
        ctx.moveTo(p.x - p.vx * tail, p.y - p.vy * tail);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    /* The vignette. */
    g = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.25,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.75,
    );
    g.addColorStop(0, rgba(P.veil, P.veilCentre));
    g.addColorStop(1, rgba(P.veil, P.veilEdge));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function frame(now: number): void {
    raf = requestAnimationFrame(frame);
    const dt = clamp((now - lastFrame) / 1000, 0.001, 0.05);
    lastFrame = now;
    readScroll(dt);
    /* While nothing is happening the drift is slow enough to draw at half rate. */
    const calm = s.e < 0.03 && s.spike < 0.03;
    if (calm && now - lastDraw < 32) return;
    const step = clamp((now - lastDraw) / 1000, 0.001, 0.05);
    lastDraw = now;
    paint(step, now / 1000);
  }

  function start(): void {
    if (running || document.hidden || reducedQuery.matches) return;
    running = true;
    /* Resume from where the page is now, so time away is not read as a burst. */
    rawLast = window.scrollY;
    s.y = rawLast;
    prevY = s.y;
    s.v = 0;
    s.e = 0;
    s.spike = 0;
    eLast = 0;
    lastFrame = lastDraw = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function stop(): void {
    running = false;
    cancelAnimationFrame(raf);
  }

  /** One motionless frame, for reduced motion and for redraws while stopped. */
  function still(): void {
    paint(0, 0);
  }

  function settle(): void {
    if (reducedQuery.matches || document.hidden) {
      stop();
      if (reducedQuery.matches) still();
    } else {
      start();
    }
  }

  new ResizeObserver(() => {
    if (fit()) {
      /* A resized canvas is blank until painted; paint now rather than next frame. */
      paint(0, lastFrame / 1000);
    }
  }).observe(canvas);

  new MutationObserver(() => {
    palette = pick();
    if (!running) still();
  }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  document.addEventListener('visibilitychange', settle);
  reducedQuery.addEventListener('change', settle);

  fit();
  /* Settle the first ambient clouds in place so the opening frame is already full. */
  settle();
  if (!running) still();
}
