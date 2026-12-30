// The full-screen photo viewer behind the galleries. Every gesture here is real input: mouse and
// keys through the browser's input pipeline, touch through the DevTools protocol.
import type { CDPSession, Locator, Page } from '@playwright/test';
import { devices } from '@playwright/test';
import { expect, test } from './standards/fixtures.ts';

/** A firearm with five gallery photographs. */
const GUN = './guns/akm/';
const COUNT = 5;

const viewer = (page: Page) => page.getByTestId('photo-viewer');
const counter = (page: Page) => page.getByTestId('viewer-counter');
const thumbnails = (page: Page) => page.locator('a[data-photo]');
const at = (n: number) => `${n} / ${COUNT}`;
const fromTop = (page: Page) => page.evaluate(() => window.scrollY);

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
const box = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;
const centre = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** The photograph now showing. */
const shown = (page: Page) => viewer(page).locator('.slide[aria-hidden="false"] img');
/** The area the photographs and arrows sit in. */
const area = (page: Page) => page.getByTestId('viewer-area');

/** The current photograph is centred in its area, once the track has come to rest. */
async function expectCentred(page: Page) {
  await expect
    .poll(async () => Math.abs(centre(await box(shown(page))).x - centre(await box(area(page))).x))
    .toBeLessThan(1);
}

async function ready(page: Page, path = GUN) {
  await page.goto(path);
  await expect(page.locator('[data-viewer]')).toBeAttached();
  await thumbnails(page).first().scrollIntoViewIfNeeded();
}

test.describe('photo viewer: mouse and keyboard', () => {
  async function openAt(page: Page, i: number) {
    await thumbnails(page).nth(i).click();
    await expect(viewer(page)).toBeVisible();
    await expect(counter(page)).toHaveText(at(i + 1));
    await expectCentred(page);
  }

  /** A point of the dark area: inside the photo area, clear of the picture and the arrows. */
  async function darkPoint(page: Page) {
    const a = await box(area(page));
    const picture = await box(shown(page));
    const point = { x: a.x + 6, y: a.y + 6 };
    expect(point.x < picture.x || point.y < picture.y).toBe(true);
    return point;
  }

  async function drag(page: Page, from: { x: number; y: number }, dx: number, dy = 0) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
    await page.mouse.up();
  }

  test('a click opens a modal viewer, and Escape gives the page and the focus back', async ({
    page,
    problems,
  }) => {
    await ready(page);
    // Where the page stands at the moment of the click.
    await page.evaluate(() =>
      addEventListener('click', () => (document.body.dataset.y = String(scrollY)), {
        capture: true,
        once: true,
      }),
    );
    await openAt(page, 1);
    const before = Number(await page.evaluate(() => document.body.dataset.y));
    expect(await fromTop(page)).toBe(before);
    expect(await viewer(page).evaluate((d) => d.matches(':modal'))).toBe(true);
    await expect(viewer(page).getByTestId('viewer-about')).not.toBeEmpty();
    await expect(viewer(page).locator('.strip button')).toHaveCount(COUNT);

    await page.mouse.move(5, 200);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(200);
    expect(await fromTop(page)).toBe(before);

    await page.keyboard.press('Escape');
    await expect(viewer(page)).toBeHidden();
    await expect(thumbnails(page).nth(1)).toBeFocused();
    expect(await fromTop(page)).toBe(before);
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('');
    expect(problems).toEqual([]);
  });

  test('Enter on a thumbnail opens it, and the keys move without looping', async ({ page }) => {
    await ready(page);
    await thumbnails(page).first().focus();
    await page.keyboard.press('Enter');
    await expect(counter(page)).toHaveText(at(1));

    for (const [key, n] of [
      ['ArrowLeft', 1],
      ['ArrowRight', 2],
      ['End', COUNT],
      ['ArrowRight', COUNT],
      ['ArrowLeft', COUNT - 1],
      ['Home', 1],
    ] as const) {
      await page.keyboard.press(key);
      await expect(counter(page)).toHaveText(at(n));
    }
    await expectCentred(page);
  });

  test('arrows and thumbnails change the photograph, and an end arrow keeps focus', async ({
    page,
  }) => {
    await ready(page);
    await openAt(page, 0);
    const previous = page.getByRole('button', { name: 'Previous photo' });
    const next = page.getByRole('button', { name: 'Next photo' });
    await expect(previous).toHaveAttribute('aria-disabled', 'true');

    for (let n = 2; n <= COUNT; n++) {
      await next.click();
      await expect(counter(page)).toHaveText(at(n));
    }
    await expect(next).toHaveAttribute('aria-disabled', 'true');
    await expect(next).toBeFocused();
    await next.click({ force: true });
    await expect(counter(page)).toHaveText(at(COUNT));

    await page.getByRole('button', { name: 'Show photo 3' }).click();
    await expect(counter(page)).toHaveText(at(3));
    await expectCentred(page);
  });

  test('a click closes on the dark area only', async ({ page }) => {
    await ready(page);
    await openAt(page, 2);

    const photo = centre(await box(shown(page)));
    await page.mouse.click(photo.x, photo.y);
    const about = centre(await box(page.getByTestId('viewer-about')));
    await page.mouse.click(about.x, about.y);
    await page.mouse.click((await box(counter(page))).x + 4, (await box(counter(page))).y + 4);
    await expect(viewer(page)).toBeVisible();

    // A drag that starts and ends on the dark area is not a click.
    const dark = await darkPoint(page);
    await drag(page, dark, 0, 40);
    await expect(viewer(page)).toBeVisible();

    await page.mouse.click(dark.x, dark.y);
    await expect(viewer(page)).toBeHidden();
    await expect(thumbnails(page).nth(2)).toBeFocused();
  });

  test('the credit button and a Ctrl+click are left alone', async ({ page }) => {
    await ready(page);
    await page.locator('#gallery figure').first().getByRole('button').first().click();
    await expect(page.locator('#img-akm-0')).toBeVisible();
    await expect(viewer(page)).toBeHidden();
    await page.keyboard.press('Escape');

    const opened = page.context().waitForEvent('page');
    await thumbnails(page)
      .first()
      .click({ modifiers: ['ControlOrMeta'] });
    await (await opened).close();
    await expect(viewer(page)).toBeHidden();
  });

  test('a mouse drag moves one photograph, however long', async ({ page }) => {
    await ready(page);
    await openAt(page, 0);
    const middle = centre(await box(area(page)));
    await drag(page, middle, -700);
    await expect(counter(page)).toHaveText(at(2));
    await expectCentred(page);
    await drag(page, middle, 700);
    await expect(counter(page)).toHaveText(at(1));
    await drag(page, middle, 300);
    await expect(counter(page)).toHaveText(at(1));
    await expectCentred(page);
    await expect(viewer(page)).toBeVisible();
  });

  test('the full-screen button enters and leaves full screen, and the photo stays centred', async ({
    page,
  }) => {
    await ready(page);
    await openAt(page, 3);
    await page.getByRole('button', { name: 'Enter full screen' }).click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await expectCentred(page);
    await page.getByRole('button', { name: 'Exit full screen' }).click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    await expectCentred(page);

    // Closing from full screen leaves it too.
    await page.getByRole('button', { name: 'Enter full screen' }).click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.getByRole('button', { name: 'Close photo viewer' }).click();
    await expect(viewer(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  });

  test('a resized window keeps the photograph centred, also after closing', async ({ page }) => {
    await ready(page);
    await openAt(page, 4);
    await page.setViewportSize({ width: 800, height: 600 });
    await expectCentred(page);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1100, height: 700 });
    await openAt(page, 2);
  });

  test('one photograph has no arrows and no strip', async ({ page }) => {
    await ready(page, './cartridges/9x19mm/');
    const count = await thumbnails(page).count();
    test.skip(count !== 1, 'this cartridge has gained photographs');
    await thumbnails(page).first().click();
    await expect(counter(page)).toHaveText('1 / 1');
    await expect(viewer(page).locator('.arrow, .strip')).toHaveCount(0);
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('a thumbnail is a plain link to its picture', async ({ page }) => {
      await page.goto(GUN);
      const href = await thumbnails(page).first().getAttribute('href');
      expect(href).toMatch(/\/images\/guns\/akm\/.+\.webp$/);
      await thumbnails(page).first().click();
      await expect(page).toHaveURL(new RegExp(`${href}$`));
    });
  });
});

test.describe('photo viewer: touch', () => {
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  test.use(phone);

  type Point = { x: number; y: number };
  const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove', points: Point[]) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })),
    });
  const lift = (cdp: CDPSession) =>
    cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  /** One DevTools session for each page: a new one for every gesture can lose the next tap. */
  const sessions = new WeakMap<Page, Promise<CDPSession>>();
  const session = (page: Page) => {
    if (!sessions.has(page)) sessions.set(page, page.context().newCDPSession(page));
    return sessions.get(page)!;
  };

  async function move(page: Page, cdp: CDPSession, from: Point, to: Point, ms: number) {
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      await page.waitForTimeout(ms / steps);
      await touch(cdp, 'touchMove', [
        { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps },
      ]);
    }
  }

  async function swipe(page: Page, from: Point, dx: number, dy = 0, ms = 100) {
    const cdp = await session(page);
    await touch(cdp, 'touchStart', [from]);
    await move(page, cdp, from, { x: from.x + dx, y: from.y + dy }, ms);
    await lift(cdp);
    await page.waitForTimeout(100);
  }

  async function tap(page: Page, point: Point) {
    const cdp = await session(page);
    await touch(cdp, 'touchStart', [point]);
    await lift(cdp);
    await page.waitForTimeout(100);
  }

  async function openFirst(page: Page) {
    await ready(page);
    await tap(page, centre(await box(thumbnails(page).first())));
    await expect(viewer(page)).toBeVisible();
    await expect(counter(page)).toHaveText(at(1));
    await expectCentred(page);
    return centre(await box(area(page)));
  }

  test('a tap opens, and a sideways swipe moves one photograph without looping', async ({
    page,
    problems,
  }) => {
    const middle = await openFirst(page);
    const before = await fromTop(page);

    await swipe(page, middle, 200);
    await expect(counter(page)).toHaveText(at(1));
    await swipe(page, { x: middle.x + 180, y: middle.y }, -360, 0, 60);
    await expect(counter(page)).toHaveText(at(2));
    await expectCentred(page);
    await swipe(page, middle, 200);
    await expect(counter(page)).toHaveText(at(1));
    // A short, slow pull is not a swipe.
    await swipe(page, middle, -60, 0, 600);
    await expect(counter(page)).toHaveText(at(1));
    await expectCentred(page);

    expect(await fromTop(page)).toBe(before);
    expect(problems).toEqual([]);
  });

  test('a swipe may start on an arrow, and a tap on an arrow still works', async ({ page }) => {
    await openFirst(page);
    const next = centre(await box(page.getByRole('button', { name: 'Next photo' })));
    await tap(page, next);
    await expect(counter(page)).toHaveText(at(2));
    // One swipe from the arrow: one photograph, not a swipe and a press as well.
    await swipe(page, next, -200);
    await expect(counter(page)).toHaveText(at(3));
    await page.waitForTimeout(300);
    await expect(counter(page)).toHaveText(at(3));
    // A tiny, very fast flick is both a swipe and a tap to the browser: one photograph. The event
    // times are what make it a flick, however slowly the calls arrive.
    const cdp = await session(page);
    const now = Date.now() / 1000;
    const timed = (type: 'touchStart' | 'touchMove' | 'touchEnd', ms: number, x?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: x === undefined ? [] : [{ x, y: next.y }],
        timestamp: now + ms / 1000,
      });
    await page.evaluate(() =>
      addEventListener('click', () => (document.body.dataset.clicked = 'yes'), {
        capture: true,
        once: true,
      }),
    );
    await timed('touchStart', 0, next.x);
    await timed('touchMove', 8, next.x - 14);
    await timed('touchEnd', 16);
    await expect(page.locator('body')).toHaveAttribute('data-clicked', 'yes');
    await page.waitForTimeout(300);
    await expect(counter(page)).toHaveText(at(4));

    // A tap that wobbles past the drag threshold is still a tap on the arrow.
    await swipe(page, next, -13, 0, 200);
    await expect(counter(page)).toHaveText(at(5));
  });

  test('swipe down closes; a tap on the dark area, a short pull and a swipe up do not', async ({
    page,
  }) => {
    const middle = await openFirst(page);
    const a = await box(area(page));
    await tap(page, { x: a.x + 6, y: a.y + 6 });
    await expect(viewer(page)).toBeVisible();
    await swipe(page, middle, 0, 60, 600);
    await expect(viewer(page)).toBeVisible();
    await swipe(page, middle, 0, -200);
    await expect(viewer(page)).toBeVisible();
    await expect(counter(page)).toHaveText(at(1));

    await swipe(page, middle, 0, 220);
    await expect(viewer(page)).toBeHidden();
    await expect(thumbnails(page).first()).toBeFocused();

    // Opened again, the photo area is back where it belongs.
    // Chrome can swallow a tap that follows a quick swipe at once.
    await page.waitForTimeout(600);
    await thumbnails(page).nth(1).scrollIntoViewIfNeeded();
    await tap(page, centre(await box(thumbnails(page).nth(1))));
    await expect(counter(page)).toHaveText(at(2));
    expect(await viewer(page).locator('.stage').getAttribute('style')).not.toContain('translate');
    await expectCentred(page);
  });

  test('a second finger cancels the swipe', async ({ page }) => {
    const middle = await openFirst(page);
    const cdp = await session(page);
    const first = { x: middle.x + 80, y: middle.y };
    const second = { x: middle.x - 80, y: middle.y + 60 };
    await touch(cdp, 'touchStart', [first]);
    await touch(cdp, 'touchMove', [{ x: first.x - 40, y: first.y }]);
    await touch(cdp, 'touchStart', [{ x: first.x - 40, y: first.y }, second]);
    await touch(cdp, 'touchMove', [{ x: first.x - 200, y: first.y }, second]);
    await lift(cdp);
    await expect(counter(page)).toHaveText(at(1));
    await expectCentred(page);
  });

  test('the track follows the finger, and with reduced motion it only jumps', async ({ page }) => {
    const track = () => viewer(page).locator('.track').getAttribute('style');
    const middle = await openFirst(page);

    const half = async () => {
      const cdp = await session(page);
      const to = { x: middle.x - 150, y: middle.y };
      await touch(cdp, 'touchStart', [middle]);
      await move(page, cdp, middle, to, 100);
      const during = await track();
      await lift(cdp);
      return during;
    };

    const resting = await track();
    expect(await half()).not.toBe(resting);
    await expect(counter(page)).toHaveText(at(2));
    await expectCentred(page);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await track();
    expect(await half()).toBe(still);
    await expect(counter(page)).toHaveText(at(3));
    await expectCentred(page);
  });

  test('nothing spills on a phone, upright or on its side', async ({ page }) => {
    await openFirst(page);
    for (const size of [
      { width: 360, height: 640 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(size);
      await expectCentred(page);
      const layout = await viewer(page).evaluate((dialog) => ({
        sideways: dialog.scrollWidth - dialog.clientWidth,
        down: dialog.scrollHeight - dialog.clientHeight,
      }));
      expect(layout).toEqual({ sideways: 0, down: 0 });
      expect((await box(area(page))).height).toBeGreaterThan(size.height * 0.4);
      const strip = await box(viewer(page).locator('.strip'));
      expect(strip.y + strip.height).toBeLessThanOrEqual(size.height + 0.5);
      const picture = await box(shown(page));
      expect(picture.width).toBeLessThanOrEqual(size.width);
      expect(picture.height).toBeGreaterThan(100);
    }
  });
});
