import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const PLAYWRIGHT_PATH =
  process.env.PLAYWRIGHT_PATH ||
  "/root/.t3/runtime/versions/0.1.16/node_modules/playwright-core/index.mjs";
const CHROME_PATH =
  process.env.CHROME_PATH ||
  "/root/.t3/tools/chrome-headless-shell/linux64/158.0.8127.88/chrome-headless-shell";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function startStaticServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === "/") {
        relPath = "/index.html";
      }
      const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
      const filePath = path.resolve(ROOT_DIR, `.${path.sep}${safePath}`);

      if (!filePath.startsWith(ROOT_DIR)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }

      const stat = await fs.stat(filePath).catch(() => null);
      if (!stat || !stat.isFile()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      const body = await fs.readFile(filePath);
      res.writeHead(200, { "Content-Type": contentType });
      res.end(body);
    } catch (err) {
      res.writeHead(500);
      res.end(String(err));
    }
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getRelativeDateKey(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return getLocalDateKey(d);
}

async function installExternalRoutes(page, { failThumbs = false } = {}) {
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith("http://127.0.0.1:") || url.startsWith("data:") || url.startsWith("blob:")) {
      await route.continue();
      return;
    }

    if (url.includes("i.ytimg.com")) {
      if (failThumbs) {
        await route.abort("failed");
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: Buffer.from(TINY_PNG_BASE64, "base64"),
      });
      return;
    }

    if (url.includes("youtube-nocookie.com") || url.includes("youtube.com")) {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><html><body><p>Stubbed YouTube Embed</p></body></html>",
      });
      return;
    }

    await route.abort();
  });
}

async function installClipboardMock(page) {
  await page.addInitScript(() => {
    window.__copiedTexts = [];
    const mockWrite = async (text) => {
      window.__copiedTexts.push(String(text));
    };
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: mockWrite },
      });
    } catch {
      if (navigator.clipboard) {
        navigator.clipboard.writeText = mockWrite;
      }
    }
  });
}

async function withPage(browser, options, fn) {
  const {
    viewport = { width: 390, height: 844 },
    failThumbs = false,
    mockClipboard = false,
    reducedMotion = false,
  } = options || {};

  const context = await browser.newContext({
    viewport,
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
  });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      if (failThumbs && msg.text().startsWith("Failed to load resource:")) {
        return;
      }
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message || String(err));
  });

  await installExternalRoutes(page, { failThumbs });
  if (mockClipboard) {
    await installClipboardMock(page);
  }

  try {
    await fn(page, context, { consoleErrors, pageErrors });
    assert.deepEqual(
      pageErrors,
      [],
      `Expected zero uncaught page errors, got: ${pageErrors.join(" | ")}`,
    );
    assert.deepEqual(
      consoleErrors,
      [],
      `Expected zero console errors, got: ${consoleErrors.join(" | ")}`,
    );
  } finally {
    await context.close();
  }
}

async function testGroup1RuntimeAndViewports(browser, baseUrl) {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 320, height: 568 },
    { width: 1280, height: 800 },
  ]) {
    await withPage(browser, { viewport }, async (page) => {
      await page.goto(`${baseUrl}/index.html`, { waitUntil: "networkidle" });
      await page.locator("#workout-title").waitFor({ state: "visible" });

      // Basic smoke interactions on every viewport
      await page.locator(".program-tab").nth(1).click();
      await assert.doesNotReject(async () => {
        const title = await page.locator("#workout-title").textContent();
        assert.match(title || "", /Pull Session/i);
      });

      await page.locator(".program-tab").nth(0).click();
      const firstSet = page.locator(".exercise-card").first().locator(".set-btn").first();
      await firstSet.click();
      await page.locator("#rest-banner").waitFor({ state: "visible" });
      await page.locator("#rest-dismiss").click();
      await page.locator("#rest-banner").waitFor({ state: "hidden" });

      await page.locator("#history-btn").click();
      await page.locator("#history-dialog").waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await page.locator("#history-dialog").waitFor({ state: "hidden" });
    });
  }
  await withPage(browser, {}, async (page, context) => {
    await page.goto(`${baseUrl}/index.html#push`);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    assert.equal(await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"), "assets/icon-180.png");
    await context.setOffline(true);
    const response = await page.reload();
    assert.equal(response.fromServiceWorker(), true);
    await page.locator(".set-btn").first().click();
    assert.equal(await page.locator("#sets-counter").textContent(), "1 / 15 sets");
  });
}

async function testGroup2ProgramSwitchingAndDeepLinking(browser, baseUrl) {
  // #pull hash
  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html#pull`, { waitUntil: "networkidle" });
    assert.match(await page.locator("#workout-title").textContent(), /Pull Session/);
    assert.equal(
      await page.locator('.program-tab[aria-current="page"]').textContent().then((t) => t?.includes("Pull")),
      true,
    );
  });

  // #legs hash
  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html#legs`, { waitUntil: "networkidle" });
    assert.match(await page.locator("#workout-title").textContent(), /Legs Session/);
  });

  // Normalize query links before a subsequent hash navigation and reload.
  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html?program=pull`, { waitUntil: "networkidle" });
    assert.match(await page.locator("#workout-title").textContent(), /Pull Session/);

    assert.equal(page.url(), `${baseUrl}/index.html#pull`);
    assert.equal(await page.evaluate(() => localStorage.getItem("gym-stuff:active-program:v1")), "pull");
    await page.evaluate(() => { location.hash = "push"; });
    await page.locator("#workout-title", { hasText: "Push Session" }).waitFor();
    await page.reload();
    assert.equal(page.url(), `${baseUrl}/index.html#push`);
    assert.equal(await page.locator("#workout-title").textContent(), "Push Session");
    await page.evaluate(() => {
      history.replaceState(null, "", "?program=push&workout=pull&other=1#push");
      location.hash = "legs";
    });
    await page.locator("#workout-title", { hasText: "Legs Session" }).waitFor();
    assert.equal(page.url(), `${baseUrl}/index.html?other=1#legs`);
  });

  // ?workout=legs and hashchange + invalid hash fallback + tab badges
  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html?workout=legs`, { waitUntil: "networkidle" });
    assert.match(await page.locator("#workout-title").textContent(), /Legs Session/);

    // hashchange switches program cleanly
    await page.evaluate(() => {
      window.location.hash = "#pull";
    });
    await page.waitForFunction(() =>
      document.getElementById("workout-title")?.textContent?.includes("Pull Session"),
    );

    // Log a set on Pull and check tab badge updates
    const pullTab = page.locator(".program-tab").nth(1);
    const beforeTabHtml = await pullTab.innerHTML();
    await page.locator(".exercise-card").first().locator(".set-btn").first().click();
    await page.waitForFunction(
      ({ idx, prev }) => {
        const tabs = document.querySelectorAll(".program-tab");
        return tabs[idx] && tabs[idx].innerHTML !== prev;
      },
      { idx: 1, prev: beforeTabHtml },
    );
    const pullTabText = await pullTab.textContent();
    const hasBadgeEl =
      (await pullTab.locator(".tab-badge, .tab-dot, [data-progress]").count()) > 0;
    assert.ok(
      /1\s*\/\s*15|✓/.test(pullTabText || "") || hasBadgeEl,
      `Expected Pull tab to show logged-set badge/indicator, got text=${pullTabText}`,
    );

    // Invalid hash fallback on load -> falls back cleanly (to saved active program or Push)
    await page.goto(`${baseUrl}/index.html#does-not-exist`, { waitUntil: "networkidle" });
    const fallbackTitle = await page.locator("#workout-title").textContent();
    assert.match(fallbackTitle || "", /Push Session|Pull Session|Legs Session/);

    // Keyboard activation of .program-tab keeps focus on the active .program-tab (not document.body)
    const pullTabAfterReload = page.locator(".program-tab").nth(1);
    await pullTabAfterReload.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() =>
      document.getElementById("workout-title")?.textContent?.includes("Pull Session"),
    );
    const activeAfterTabKey = await page.evaluate(() => ({
      isTab: Boolean(document.activeElement?.classList?.contains("program-tab")),
      ariaCurrent: document.activeElement?.getAttribute("aria-current"),
      tag: document.activeElement?.tagName,
    }));
    assert.equal(
      activeAfterTabKey.isTab && activeAfterTabKey.ariaCurrent === "page",
      true,
      `Expected focus to stay on active .program-tab after keyboard activation, got ${JSON.stringify(activeAfterTabKey)}`,
    );
  });
}

async function testGroup3SessionPersistenceAndSanitization(browser, baseUrl) {
  const todayKey = getLocalDateKey();
  const yesterdayKey = getRelativeDateKey(-1);
  const futureKey = "2099-01-01";
  const oldCorruptKey = "2020-01-01";

  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html#push`, { waitUntil: "networkidle" });

    const firstCard = page.locator(".exercise-card").first();
    const fourthCard = page.locator(".exercise-card").nth(3); // Lateral Raises, step 1 kg

    // Stepper explicit step labels
    const firstSteppers = await firstCard.locator(".stepper-btn").allTextContents();
    assert.ok(
      firstSteppers.some((t) => /[-−]\s*2\.5/.test(t)) &&
        firstSteppers.some((t) => /\+\s*2\.5/.test(t)),
      `Expected ±2.5 step labels on Chest Press, got ${JSON.stringify(firstSteppers)}`,
    );
    const fourthSteppers = await fourthCard.locator(".stepper-btn").allTextContents();
    assert.ok(
      fourthSteppers.some((t) => /[-−]\s*1/.test(t)) &&
        fourthSteppers.some((t) => /\+\s*1/.test(t)),
      `Expected ±1 step labels on Lateral Raises, got ${JSON.stringify(fourthSteppers)}`,
    );

    // Stepper click
    const weightInput = firstCard.locator(".weight-input");
    assert.equal(await weightInput.inputValue(), "60");
    await firstCard.locator(".stepper-btn").nth(1).click();
    assert.equal(await weightInput.inputValue(), "62.5");

    // Default reset chip appears when modified and reverts to 60
    const resetChip = firstCard.locator("button", { hasText: /default.*60/i });
    await resetChip.waitFor({ state: "visible" });
    await resetChip.click();
    assert.equal(await weightInput.inputValue(), "60");
    await resetChip.waitFor({ state: "hidden" });

    // Direct numeric input + clamp [0, 1000]
    await weightInput.fill("1500");
    await weightInput.blur();
    assert.equal(await weightInput.inputValue(), "1000");
    await weightInput.fill("0");
    await weightInput.blur();
    assert.equal(await weightInput.inputValue(), "0");
    await weightInput.fill("65");
    await weightInput.blur();
    assert.equal(await weightInput.inputValue(), "65");
    await weightInput.fill("-25");
    await weightInput.blur();
    const afterNegative = Number.parseFloat(await weightInput.inputValue());
    assert.ok(
      Number.isFinite(afterNegative) && afterNegative >= 0 && afterNegative <= 1000,
      `Expected negative input to clamp or revert within [0, 1000], got ${afterNegative}`,
    );
    await weightInput.fill("65");
    await weightInput.blur();
    assert.equal(await weightInput.inputValue(), "65");

    // Multi-line note-input textarea persistence
    const noteInput = firstCard.locator(".note-input");
    const tagName = await noteInput.evaluate((el) => el.tagName.toLowerCase());
    assert.equal(tagName, "textarea", "Expected .note-input to be a <textarea>");
    await noteInput.fill("Seat pin 4\nControlled eccentric");

    // Set toggles, #sets-counter, #progress-track ARIA, .is-complete, .is-next
    assert.equal(await firstCard.evaluate((el) => el.classList.contains("is-next")), true);
    const setBtns = firstCard.locator(".set-btn");
    await setBtns.nth(0).click();
    assert.equal(await setBtns.nth(0).getAttribute("aria-pressed"), "true");
    assert.match(await page.locator("#sets-counter").textContent(), /1\s*\/\s*15/);
    assert.equal(await page.locator("#progress-track").getAttribute("aria-valuenow"), "1");
    assert.equal(await page.locator("#progress-track").getAttribute("aria-valuemax"), "15");

    await setBtns.nth(1).click();
    await setBtns.nth(2).click();
    assert.equal(await firstCard.evaluate((el) => el.classList.contains("is-complete")), true);
    assert.equal(await firstCard.evaluate((el) => el.classList.contains("is-next")), false);
    assert.equal(
      await page.locator(".exercise-card").nth(1).evaluate((el) => el.classList.contains("is-next")),
      true,
    );

    // Reload and verify localStorage persistence
    await page.reload({ waitUntil: "networkidle" });
    const reloadedFirst = page.locator(".exercise-card").first();
    assert.equal(await reloadedFirst.locator(".weight-input").inputValue(), "65");
    assert.equal(
      await reloadedFirst.locator(".note-input").inputValue(),
      "Seat pin 4\nControlled eccentric",
    );
    assert.equal(await reloadedFirst.evaluate((el) => el.classList.contains("is-complete")), true);
    assert.match(await page.locator("#sets-counter").textContent(), /3\s*\/\s*15/);

    const storedRaw = await page.evaluate(
      (k) => window.localStorage.getItem(k),
      `gym-stuff:session:v1:push:${todayKey}`,
    );
    assert.ok(storedRaw, "Expected today's session key in localStorage");
    const parsed = JSON.parse(storedRaw);
    assert.equal(parsed.exercises["chest-press"].weightKg, 65);
    assert.deepEqual(parsed.exercises["chest-press"].sets, [true, true, true]);
  });

  // Corrupt JSON and out-of-range sanitization
  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html#push`, { waitUntil: "networkidle" });
    await page.evaluate((k) => {
      window.localStorage.setItem(k, "{corrupt-json!!!");
    }, `gym-stuff:session:v1:push:${todayKey}`);
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator(".exercise-card").first().locator(".weight-input").inputValue(), "60");
    assert.match(await page.locator("#sets-counter").textContent(), /0\s*\/\s*15/);

    await page.evaluate((k) => {
      window.localStorage.setItem(
        k,
        JSON.stringify({
          exercises: {
            "chest-press": {
              weightKg: 99999,
              sets: [true, "truthy", false, true, true],
              note: "x".repeat(750),
              videoMode: "invalid-mode",
            },
          },
        }),
      );
    }, `gym-stuff:session:v1:push:${todayKey}`);
    await page.reload({ waitUntil: "networkidle" });
    const card1 = page.locator(".exercise-card").first();
    assert.equal(await card1.locator(".weight-input").inputValue(), "60");
    assert.equal(await card1.locator(".set-btn").count(), 3);
    assert.equal(await card1.locator(".set-btn").nth(0).getAttribute("aria-pressed"), "true");
    assert.equal(await card1.locator(".set-btn").nth(1).getAttribute("aria-pressed"), "true");
    assert.equal(await card1.locator(".set-btn").nth(2).getAttribute("aria-pressed"), "false");
    assert.equal((await card1.locator(".note-input").inputValue()).length, 500);
  });

  // Previous-day calibration seeding (ignoring future & corrupt keys) + Reset stays reset after reload
  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html#push`, { waitUntil: "networkidle" });
    await page.evaluate(
      ({ today, yesterday, earlier, future, corrupt }) => {
        localStorage.setItem(`gym-stuff:session:v1:push:${today}`, "{corrupt");
        localStorage.setItem(`gym-stuff:session:v1:push:${yesterday}`, JSON.stringify({
          exercises: { "chest-press": { weightKg: 60, sets: [false, false, false] } },
        }));
        window.localStorage.setItem(
          `gym-stuff:session:v1:push:${earlier}`,
          JSON.stringify({
            exercises: {
              "chest-press": {
                weightKg: 72.5,
                sets: [true, true, true],
                note: "Seat pin 5",
                videoMode: "primary",
              },
              "pec-deck": {
                weightKg: 42.5,
                sets: [true, false, false],
                note: "",
                videoMode: "alt",
              },
            },
          }),
        );
        window.localStorage.setItem(
          `gym-stuff:session:v1:push:${future}`,
          JSON.stringify({
            exercises: {
              "chest-press": { weightKg: 999, sets: [true, true, true], note: "future" },
            },
          }),
        );
        window.localStorage.setItem(`gym-stuff:session:v1:push:${corrupt}`, "{bad-json");
      },
      { today: todayKey, yesterday: yesterdayKey, earlier: getRelativeDateKey(-2), future: futureKey, corrupt: oldCorruptKey },
    );

    await page.reload({ waitUntil: "networkidle" });
    const card1 = page.locator(".exercise-card").first();
    const card3 = page.locator(".exercise-card").nth(2);

    assert.equal(await card1.locator(".weight-input").inputValue(), "72.5");
    assert.equal(await card1.locator(".last-session-chip").textContent(), "Last: 72.5 kg (3/3)");
    assert.equal(await card1.locator(".last-session-note").textContent(), "Seat pin 5");
    assert.equal(await card1.locator(".note-input").inputValue(), "");
    assert.equal(await card1.locator(".set-btn").nth(0).getAttribute("aria-pressed"), "false");
    assert.equal(await card3.locator(".swap-btn").nth(1).getAttribute("aria-pressed"), "true");

    // Confirm Reset Today -> stays reset after reload (does not re-seed the prior 72.5)
    await page.locator("#reset-today-btn").click();
    assert.match(await page.locator("#reset-today-btn").textContent(), /Confirm Reset/i);
    await page.locator("#reset-today-btn").click();
    assert.equal(await card1.locator(".weight-input").inputValue(), "60");

    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator(".exercise-card").first().locator(".weight-input").inputValue(), "60");
  });
}

async function testGroup4RestTimerAndControls(browser, baseUrl) {
  await withPage(browser, {}, async (page) => {
    await page.clock.install();
    await page.goto(`${baseUrl}/index.html#push`, { waitUntil: "networkidle" });

    // Check set starts rest timer in bottom dock
    await page.locator(".exercise-card").first().locator(".set-btn").first().click();
    const banner = page.locator("#rest-banner");
    await banner.waitFor({ state: "visible" });

    // Verify #rest-banner is inside .bottom-dock (and positioned in lower half of screen)
    const bannerInBottomDock = await page.evaluate(() => {
      const dock = document.querySelector(".bottom-dock");
      const b = document.getElementById("rest-banner");
      return Boolean(dock && b && dock.contains(b));
    });
    assert.equal(bannerInBottomDock, true, "Expected #rest-banner to be docked inside .bottom-dock");

    const initialClock = await page.locator("#rest-time").textContent();
    assert.equal(initialClock?.trim(), "02:00");
    assert.match(await page.title(), /02:00.*Push Session/);

    // -15s and +30s
    await page.locator("#rest-minus").click();
    assert.equal((await page.locator("#rest-time").textContent())?.trim(), "01:45");
    await page.locator("#rest-plus").click();
    assert.equal((await page.locator("#rest-time").textContent())?.trim(), "02:15");

    // Sound toggle persists across reload
    const soundBtn = page.locator("#rest-sound-toggle");
    await soundBtn.waitFor({ state: "visible" });
    const initialSoundPressed = await soundBtn.getAttribute("aria-pressed");
    await soundBtn.click();
    const toggledSoundPressed = await soundBtn.getAttribute("aria-pressed");
    assert.notEqual(toggledSoundPressed, initialSoundPressed);

    // Tab switch preserves timer and updates document.title
    await page.locator(".program-tab").nth(1).click();
    assert.match(await page.title(), /02:15.*Pull Session/);

    // Natural timer expiration via clock fastForward reaches "done" cleanly
    await page.clock.fastForward(136000);
    await page.waitForFunction(() =>
      document.getElementById("rest-banner")?.classList.contains("is-done"),
    );
    assert.match((await page.locator("#rest-time").textContent()) || "", /Rest Done/i);

    // Dismiss restores document.title
    await page.locator("#rest-dismiss").click();
    await banner.waitFor({ state: "hidden" });
    assert.equal(await page.title(), "Pull Session — Gym Stuff");

    // Reload and verify sound preference persisted
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator("#rest-sound-toggle").getAttribute("aria-pressed"), toggledSoundPressed);

    // Manual rest trigger button on card starts timer without checking a set
    const manualRestBtn = page
      .locator(".exercise-card")
      .first()
      .locator("button", { hasText: /rest\s+(\d+s|\d+:\d+)/i });
    await manualRestBtn.waitFor({ state: "visible" });
    await manualRestBtn.click();
    await banner.waitFor({ state: "visible" });
    assert.equal(await page.locator("#sets-counter").textContent().then((s) => s?.trim().startsWith("0")), true);
  });
  await withPage(browser, { reducedMotion: true }, async (page, context, errors) => {
    const start = new Date(2026, 6, 10, 12);
    await page.clock.setFixedTime(start);
    await page.goto(`${baseUrl}/index.html#push`);
    const first = page.locator(".set-btn").first();
    const clock = page.locator("#rest-time");
    await first.click();
    assert.match(await page.locator("#rest-label").textContent(), /Next: Set 2/);
    await first.click();
    assert.match(await page.locator("#rest-label").textContent(), /Next: Set 1/);
    await page.clock.setFixedTime(new Date(+start + 110000));
    await page.reload();
    assert.equal(await clock.textContent(), "00:10");
    await page.locator("#rest-minus").click();
    assert.equal(await clock.textContent(), "Rest Done");
    assert.equal(await page.locator("#rest-banner").evaluate((el) => getComputedStyle(el).animationName), "none");
    assert.equal(await page.locator("#rest-minus").isDisabled(), true);
    await page.locator("#rest-plus").click();
    assert.equal(await clock.textContent(), "00:30");

    // Jump past the deadline and dispatch visibilitychange in the same task.
    await page.evaluate(() => {
      const now = Date.now();
      Date.now = () => now + 72000;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await clock.textContent(), "Rest Done (+0:42)");
    await page.locator("#sr-announcer", { hasText: "Rest done." }).waitFor({ state: "attached" });
    await page.clock.setFixedTime(new Date(+start + 182000));
    await page.reload();
    assert.equal(await clock.textContent(), "Rest Done (+0:42)");

    const other = await context.newPage();
    await installExternalRoutes(other);
    other.on("pageerror", (e) => errors.pageErrors.push(e.message));
    other.on("console", (msg) => {
      if (msg.type() === "error") errors.consoleErrors.push(msg.text());
    });
    await other.goto(`${baseUrl}/index.html#pull`);
    await other.locator("#rest-plus").click();
    await page.locator("#rest-time", { hasText: "00:30" }).waitFor();
    await page.locator("#rest-dismiss").click();
    await other.locator("#rest-banner").waitFor({ state: "hidden" });
    assert.equal(await other.evaluate(() => localStorage.getItem("gym-stuff:timer:v1")), null);
  });

  // Last 5 seconds countdown tick fires once per second (5..1) when sound is on, 0 when muted
  await withPage(browser, {}, async (page) => {
    await page.addInitScript(() => {
      window.__oscFreqs = [];
      class MockAudioContext {
        constructor() {
          this.state = "running";
          this.currentTime = 0;
          this.destination = {};
        }
        resume() { return Promise.resolve(); }
        createOscillator() {
          return {
            type: "sine",
            frequency: { setValueAtTime: (f) => window.__oscFreqs.push(f) },
            connect() {},
            start() {},
            stop() {},
          };
        }
        createGain() {
          return {
            gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
            connect() {},
          };
        }
      }
      window.AudioContext = MockAudioContext;
      window.webkitAudioContext = MockAudioContext;
    });
    await page.clock.install();
    await page.goto(`${baseUrl}/index.html#push`, { waitUntil: "networkidle" });
    await page.locator(".exercise-card").first().locator(".set-btn").first().click();
    // Advance to 6s remaining (114s elapsed of 120s) -> 0 ticks so far
    await page.clock.runFor(114000);
    assert.deepEqual(await page.evaluate(() => window.__oscFreqs), []);
    // Advance 5 more seconds (5, 4, 3, 2, 1) -> 5 ticks at 660 Hz
    await page.clock.runFor(5000);
    assert.deepEqual(await page.evaluate(() => window.__oscFreqs), [660, 660, 660, 660, 660]);
    // Final second -> Rest Done two-tone chime (880, 1174.66)
    await page.clock.runFor(1000);
    assert.deepEqual(await page.evaluate(() => window.__oscFreqs), [660, 660, 660, 660, 660, 880, 1174.66]);

    // Mute and restart (+30s) -> 0 tones across final 5s and completion
    await page.evaluate(() => { window.__oscFreqs = []; });
    await page.locator("#rest-sound-toggle").click();
    await page.locator("#rest-plus").click();
    await page.clock.runFor(31000);
    assert.deepEqual(await page.evaluate(() => window.__oscFreqs), []);
  });

  await withPage(browser, {}, async (page) => {
    await page.clock.setFixedTime(new Date(2026, 0, 31, 23, 59));
    await page.goto(`${baseUrl}/index.html#push`);
    await page.locator(".set-btn").first().click();
    await page.locator("#rest-dismiss").click();
    await page.clock.setFixedTime(new Date(2026, 1, 1, 0, 1));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    assert.equal(await page.locator("#session-date").getAttribute("datetime"), "2026-01-31");
    assert.match(await page.locator("#sets-counter").textContent(), /^1 /);
    await page.getByRole("button", { name: "Switch to Today" }).click();
    assert.equal(await page.locator("#session-date").getAttribute("datetime"), "2026-02-01");
    assert.match(await page.locator("#sets-counter").textContent(), /^0 /);
    await page.locator("#session-date-btn").click();
    assert.equal(await page.locator(".calendar-day.is-selected").getAttribute("data-date"), "2026-02-01");
    await page.locator("#calendar-prev-btn").click();
    assert.equal(await page.locator('[data-date="2026-01-31"] .is-started').count(), 1);
  });
}

async function testGroup5FilteringCollapseSwapVideo(browser, baseUrl) {
  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html#push`, { waitUntil: "networkidle" });

    const card1 = page.locator("#exercise-chest-press");
    const card2 = page.locator("#exercise-shoulder-press");
    const card3 = page.locator("#exercise-pec-deck"); // Pec Deck (has altVideo)

    // Complete Card 1 while in "All"
    for (let i = 0; i < 3; i++) {
      await card1.locator(".set-btn").nth(i).click();
    }

    // Switch filter to "Remaining" -> Card 1 hidden, Card 2 visible
    const remainingBtn = page.getByRole("button", { name: /^Remaining$/i });
    const allBtn = page.getByRole("button", { name: /^All$/i });
    await remainingBtn.click();
    await card1.waitFor({ state: "hidden" });
    await card2.waitFor({ state: "visible" });

    // Completing Card 2 in-place keeps Card 2 visible until re-filter/reload
    for (let i = 0; i < 3; i++) {
      await card2.locator(".set-btn").nth(i).click();
    }
    assert.equal(await card2.isVisible(), true, "Card completed in-place must stay visible until re-filter/reload");

    // Reload -> Remaining or switching All -> Remaining hides Card 2
    await allBtn.click();
    await remainingBtn.click();
    await card2.waitFor({ state: "hidden" });

    // Collapse Card 3 manually
    await allBtn.click();
    const collapseBtn1 = card1.locator(".card-collapse-btn");
    await collapseBtn1.click();
    assert.equal(await collapseBtn1.getAttribute("aria-expanded"), "false");

    // Switch back to Remaining so Card 1 is filtered out AND collapsed, then click Quick-Jump "1"
    await remainingBtn.click();
    await card1.waitFor({ state: "hidden" });
    const jumpChip1 = page
      .locator('.session-hero button, .session-hero a')
      .filter({ hasText: /^\s*(?:✓\s*)?1(?:\s*✓)?\s*$/ })
      .first();
    await jumpChip1.click();
    await card1.waitFor({ state: "visible" });
    assert.equal(await collapseBtn1.getAttribute("aria-expanded"), "true");

    // Swap toggle on Card 3 persists videoMode
    const swapBtns = card3.locator(".swap-btn");
    assert.equal(await swapBtns.nth(0).getAttribute("aria-pressed"), "true");
    assert.equal(await swapBtns.nth(1).getAttribute("aria-pressed"), "false");
    await swapBtns.nth(1).click();
    assert.equal(await swapBtns.nth(0).getAttribute("aria-pressed"), "false");
    assert.equal(await swapBtns.nth(1).getAttribute("aria-pressed"), "true");

    await page.reload({ waitUntil: "networkidle" });
    assert.equal(
      await card3.locator(".swap-btn").nth(1).getAttribute("aria-pressed"),
      "true",
    );

    // Video facade mounts youtube-nocookie.com iframe and hides on Hide Video
    let releaseEmbed;
    const stalled = new Promise((resolve) => { releaseEmbed = resolve; });
    await page.route("**/embed/VesHgJR14E8?*", async (route) => {
      await stalled;
      await route.fulfill({ contentType: "text/html", body: "<p>Ready</p>" });
    });
    await card3.locator(".video-facade-btn").click();
    const iframe = card3.locator('iframe[src*="youtube-nocookie.com/embed/VesHgJR14E8"]');
    await iframe.waitFor({ state: "visible" });
    const hint = card3.locator(".video-loading-hint");
    assert.match(await hint.textContent(), /Open in YouTube/);
    releaseEmbed();
    await hint.waitFor({ state: "detached" });
    await swapBtns.first().click();
    assert.equal(await iframe.count(), 0);
    assert.equal(await card3.locator("iframe").count(), 1);
    assert.match(await card3.locator("iframe").getAttribute("src"), /embed\/a9vQ_hwIksU/);

    await card3.locator("button", { hasText: /hide video/i }).click();
    await card3.locator("iframe").waitFor({ state: "detached" });
    await card3.locator(".video-facade-btn").waitFor({ state: "visible" });

    // Collapsed card with pre-existing multi-line note auto-sizes textarea when manually expanded
    const card2Note = card2.locator(".note-input");
    await card2Note.fill("Line 1\nLine 2\nLine 3\nLine 4");
    await card2.locator(".card-collapse-btn").click();
    assert.equal(await card2.locator(".card-collapse-btn").getAttribute("aria-expanded"), "false");
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(
      await card2.locator(".card-collapse-btn").getAttribute("aria-expanded"),
      "false",
    );
    await card2.locator(".card-collapse-btn").click();
    const noteMetrics = await card2.locator(".note-input").evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    assert.ok(
      noteMetrics.clientHeight > 44 && noteMetrics.scrollHeight <= noteMetrics.clientHeight + 2,
      `Expected expanded multi-line .note-input to resize to full height, got ${JSON.stringify(noteMetrics)}`,
    );
  });

  // Thumbnail onerror fallback + navigator.onLine = false video expand fallback
  await withPage(browser, { failThumbs: true }, async (page, context) => {
    await page.goto(`${baseUrl}/index.html#push`, { waitUntil: "networkidle" });
    const firstFacade = page.locator(".exercise-card").first().locator(".video-facade-btn");
    await firstFacade.waitFor({ state: "visible" });

    // Wait briefly for img error event to settle and verify no broken visible img element
    await page.waitForTimeout(150);
    const thumbState = await firstFacade.evaluate((btn) => {
      const img = btn.querySelector("img");
      if (!img) return { ok: true };
      const style = window.getComputedStyle(img);
      const hidden = style.display === "none" || img.hidden;
      const loadedFallback = img.complete && img.naturalWidth > 0;
      return { ok: hidden || loadedFallback, src: img.src, hidden, naturalWidth: img.naturalWidth };
    });
    assert.equal(thumbState.ok, true, `Expected graceful thumb onerror fallback, got ${JSON.stringify(thumbState)}`);

    // Offline video expand shows warning instead of mounting broken iframe
    await context.setOffline(true);
    await firstFacade.click();
    assert.equal(await page.locator(".exercise-card").first().locator("iframe").count(), 0);
    const offlineFeedbackCount = await page
      .locator(".video-offline-note, #toast-region .toast")
      .count();
    assert.ok(offlineFeedbackCount > 0, "Expected offline warning when expanding video while offline");
    await context.setOffline(false);
  });
}

async function testGroup6CheckinHistoryAndResetUndo(browser, baseUrl) {
  const todayKey = getLocalDateKey();
  const pastKey = getRelativeDateKey(-3);

  await withPage(browser, { mockClipboard: true }, async (page) => {
    await page.goto(`${baseUrl}/index.html#push`, { waitUntil: "networkidle" });

    // Seed past valid Pull session, empty Legs session, corrupt session, and unknown program session
    await page.evaluate(
      ({ past }) => {
        window.localStorage.setItem(
          `gym-stuff:session:v1:pull:${past}`,
          JSON.stringify({
            exercises: {
              "pulldown-pure": {
                weightKg: 55,
                sets: [true, true, false],
                note: "Good lat stretch",
                videoMode: "primary",
              },
            },
          }),
        );
        window.localStorage.setItem(
          `gym-stuff:session:v1:legs:${past}`,
          JSON.stringify({
            exercises: {
              "multipower-squat": {
                weightKg: 30,
                sets: [false, false, false],
                note: "",
                videoMode: "primary",
              },
            },
          }),
        );
        window.localStorage.setItem(`gym-stuff:session:v1:push:2024-01-01`, "{bad-json");
        window.localStorage.setItem(
          `gym-stuff:session:v1:unknown-prog:${past}`,
          JSON.stringify({
            exercises: { foo: { weightKg: 50, sets: [true], note: "ignored" } },
          }),
        );
      },
      { past: pastKey },
    );

    // Log Push session today
    const card1 = page.locator(".exercise-card").first();
    await card1.locator(".stepper-btn").nth(1).click(); // 62.5 kg
    await card1.locator(".set-btn").first().click();
    await card1.locator(".note-input").fill("Seat pin 4");
    await page.locator(".exercise-card").nth(2).locator(".swap-btn").nth(1).click();

    const expectedMarkdown = [
      `### ${todayKey} - Push Session (1/15 core sets)`,
      "- **Machine Chest Press (Flat)**: 1/3 sets @ 62.5 kg — Seat pin 4",
      "- **Machine Shoulder Press**: 0/3 sets @ 45 kg",
      "- **Pec Deck / Machine Chest Fly** [Swap: Incline Chest Press]: 0/3 sets @ 40 kg",
      "- **Dumbbell Lateral Raises**: 0/3 sets @ 5 kg",
      "- **Cable Triceps Pushdown (High Pulley)**: 0/3 sets @ 12.5 kg",
      "- **Seated Machine Triceps Extension** *(Optional)*: 0/2 sets @ 17.5 kg",
    ].join("\n");

    await page.locator("#copy-checkin-btn").click();
    const copied = await page.evaluate(() => window.__copiedTexts);
    assert.equal(copied.length, 1);
    assert.equal(copied[0], expectedMarkdown);

    // History dialog
    await page.locator("#history-btn").click();
    const dialog = page.locator("#history-dialog");
    await dialog.waitFor({ state: "visible" });
    assert.equal(await dialog.evaluate((d) => d.open), true);

    const dialogText = await dialog.textContent();
    assert.match(dialogText || "", /Pull Session/);
    assert.match(dialogText || "", /Push Session/);
    assert.doesNotMatch(dialogText || "", /Legs Session/); // empty session excluded
    assert.doesNotMatch(dialogText || "", /unknown-prog/i);

    // Check-in preview & in-dialog copy feedback
    assert.ok((dialogText || "").includes(`### ${todayKey} - Push Session (1/15 core sets)`));
    const dialogCopyBtn = dialog.locator("button", { hasText: /copy/i }).first();
    await dialogCopyBtn.click();
    const feedbackText = await dialog.locator("#dialog-feedback").textContent();
    assert.ok((feedbackText || "").trim().length > 0, "Expected in-dialog #dialog-feedback update");

    // Share button in dialog: success path and AbortError cancellation path
    await page.evaluate(() => {
      window.__sharedPayloads = [];
      navigator.share = async (payload) => {
        window.__sharedPayloads.push(payload);
      };
    });
    const dialogShareBtn = dialog.locator("#dialog-share-btn");
    await dialogShareBtn.click();
    const sharedPayloads = await page.evaluate(() => window.__sharedPayloads);
    assert.equal(sharedPayloads.length, 1);
    assert.equal(sharedPayloads[0].text, expectedMarkdown);
    assert.match((await dialog.locator("#dialog-feedback").textContent()) || "", /shared/i);

    await page.evaluate(() => {
      const fb = document.getElementById("dialog-feedback");
      if (fb) fb.textContent = "";
      navigator.share = async () => {
        throw new DOMException("Share canceled", "AbortError");
      };
    });
    await dialogShareBtn.click();
    await page.waitForTimeout(50);
    assert.equal(
      ((await dialog.locator("#dialog-feedback").textContent()) || "").trim(),
      "",
      "Expected AbortError on navigator.share to be silently ignored",
    );

    await page.evaluate(() => {
      navigator.share = async () => { throw new Error("Sharing blocked"); };
    });
    await dialogShareBtn.click();
    assert.equal(await page.evaluate(() => window.__copiedTexts.at(-1)), expectedMarkdown);
    assert.match(await dialog.locator("#dialog-feedback").textContent(), /Sharing unavailable.*copied/);

    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw new Error("Clipboard blocked"); };
      document.execCommand = (command) => {
        if (command !== "copy") return false;
        window.__fallbackCopy = window.getSelection().toString();
        return true;
      };
    });
    await dialogCopyBtn.click();
    assert.equal(await page.evaluate(() => window.__fallbackCopy), expectedMarkdown);
    assert.match(await dialog.locator("#dialog-feedback").textContent(), /Copied/);

    // Escape closes dialog and returns focus to #history-btn
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "history-btn");

    // Backdrop click closes dialog and returns focus to #history-btn
    await page.locator("#history-btn").click();
    await dialog.waitFor({ state: "visible" });
    const backdropPoint = await page.evaluate(() => {
      const dlg = document.getElementById("history-dialog");
      const inner = dlg?.firstElementChild;
      if (!dlg || !inner) return { x: 4, y: 4 };
      const r = inner.getBoundingClientRect();
      if (r.top > 12) return { x: Math.round(window.innerWidth / 2), y: 4 };
      if (r.left > 12) return { x: 4, y: Math.round(window.innerHeight / 2) };
      return { x: 4, y: 4 };
    });
    await page.mouse.click(backdropPoint.x, backdropPoint.y);
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "history-btn");

    await card1.locator(".card-collapse-btn").click();
    // Reset Today arm + confirm + Undo across tab switch
    await page.locator("#reset-today-btn").click();
    assert.match(await page.locator("#reset-today-btn").textContent(), /Confirm Reset/i);
    await page.locator("#reset-today-btn").click();
    assert.match(await page.locator("#sets-counter").textContent(), /0\s*\/\s*15/);

    const undoBtn = page.locator("#toast-region button", { hasText: /undo/i });
    await undoBtn.waitFor({ state: "visible" });

    await page.locator("#copy-checkin-btn").click();
    assert.equal(await page.locator("#toast-region .toast").count(), 2);
    // Switch to Pull tab BEFORE clicking Undo
    await page.locator(".program-tab").nth(1).click();
    assert.match(await page.locator("#workout-title").textContent(), /Pull Session/);
    await undoBtn.click();

    // Switch back to Push and confirm restored state persists
    await page.locator(".program-tab").nth(0).click();
    assert.equal(await card1.locator(".card-collapse-btn").getAttribute("aria-expanded"), "false");
    assert.match(await page.locator("#sets-counter").textContent(), /1\s*\/\s*15/);
    assert.equal(await page.locator(".exercise-card").first().locator(".weight-input").inputValue(), "62.5");
    assert.equal(await page.locator(".exercise-card").first().locator(".note-input").inputValue(), "Seat pin 4");
  });
  await withPage(browser, { mockClipboard: true }, async (page) => {
    await page.goto(`${baseUrl}/index.html#push`);
    const key = `gym-stuff:session:v1:push:${todayKey}`;
    const card = page.locator("#exercise-chest-press");
    const sets = card.locator(".set-btn");
    const reps = card.locator(".rep-input:visible");
    assert.equal(await reps.count(), 0);
    for (const [index, value] of ["12", "10", "9"].entries()) {
      await sets.nth(index).click();
      assert.equal(await reps.count(), index + 1);
      await reps.nth(index).fill(value);
    }
    await page.locator("#rest-sound-toggle").click();
    await page.reload();
    assert.deepEqual(await reps.evaluateAll((els) => els.map((el) => el.value)), ["12", "10", "9"]);
    await page.locator("#copy-checkin-btn").click();
    assert.match(await page.evaluate(() => window.__copiedTexts[0]), /3\/3 sets @ 60 kg \(12, 10, 9 reps\)/);
    await page.evaluate(() => {
      localStorage.setItem("other-app", "private");
      localStorage.setItem("gym-stuff:future-key", "unknown");
    });

    await page.locator("#history-btn").click();
    await page.locator("#dialog-tab-history").click();
    const downloadPromise = page.waitForEvent("download");
    await page.locator("#export-json-btn").click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), `gym-stuff-backup-${todayKey}.json`);
    const backup = JSON.parse(await fs.readFile(await download.path(), "utf8"));
    assert.deepEqual(backup, await page.evaluate(() => Object.fromEntries(
      Object.entries(localStorage).filter(([key]) => key.startsWith("gym-stuff:")),
    )));
    assert.deepEqual(JSON.parse(backup[key]).exercises["chest-press"].reps, [12, 10, 9]);

    await page.evaluate(() => localStorage.clear());
    await page.reload();
    assert.equal(await reps.count(), 0);
    await page.locator("#history-btn").click();
    await page.locator("#dialog-tab-history").click();
    const chooser = page.waitForEvent("filechooser");
    await page.locator("#import-json-btn").click();
    await (await chooser).setFiles(await download.path());
    const feedback = page.locator("#dialog-feedback");
    await feedback.filter({ hasText: "Imported 1 session and preferences." }).waitFor();
    assert.match(await page.locator(".history-entry").textContent(), /12, 10, 9 reps/);
    assert.equal(await page.evaluate(() => localStorage.getItem("gym-stuff:future-key")), null);
    assert.equal(await page.evaluate(() => localStorage.getItem("gym-stuff:timer:v1")), null);
    await page.locator("#dialog-tab-checkin").click();
    assert.match(await page.locator("#checkin-preview").textContent(), /12, 10, 9 reps/);
    await page.keyboard.press("Escape");
    assert.equal(await reps.first().inputValue(), "12");
    assert.equal(await page.locator("#rest-sound-toggle").getAttribute("aria-pressed"), "false");
    await page.reload();
    assert.equal(await reps.last().inputValue(), "9");
    await sets.last().click();
    assert.equal(await reps.count(), 2);
    await sets.last().click();
    assert.equal(await reps.last().inputValue(), "");

    // Ignore foreign and malformed keys. Sanitize values in recognized sessions.
    await page.locator("#history-btn").click();
    await page.locator("#dialog-tab-history").click();
    const input = page.locator("#import-json-file");
    const upload = (body) => input.setInputFiles({
      name: "test.json", mimeType: "application/json", buffer: Buffer.from(body),
    });
    await upload("{bad");
    await feedback.filter({ hasText: "Unable to read" }).waitFor();
    const dirty = JSON.parse(backup[key]);
    dirty.exercises["chest-press"].reps = [0, 101, 2.5];
    dirty.exercises["chest-press"].weightKg = -1;
    await upload(JSON.stringify({
      [key]: JSON.stringify(dirty),
      "other-app": "overwrite",
      "gym-stuff:session:v1:push:2026-02-31": dirty,
      "gym-stuff:session:v1:unknown:2026-02-28": dirty,
      "gym-stuff:session:v1:pull:2026-02-28": "{bad",
    }));
    await feedback.filter({ hasText: "Imported 1 session." }).waitFor();
    const result = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key);
    assert.deepEqual(result.exercises["chest-press"].reps, [0, null, null]);
    assert.equal(result.exercises["chest-press"].weightKg, 60);
    assert.equal(await page.evaluate(() => localStorage.getItem("other-app")), null);
    assert.equal(await page.locator(".history-entry").count(), 1);
  });

  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html#push`);
    await page.evaluate(() => {
      Storage.prototype.setItem = () => { throw new DOMException("Full", "QuotaExceededError"); };
    });
    await page.locator(".set-btn").first().click();
    const warning = page.locator(".toast", { hasText: "Couldn't save" });
    await warning.locator(".toast-dismiss-btn").click();
    await page.locator(".set-btn").nth(1).click();
    assert.equal(await warning.count(), 0);
    assert.match(await page.locator("#sets-counter").textContent(), /^2 /);
  });
}

async function testGroup7LayoutAndAccessibility(browser, baseUrl) {
  const viewports = [
    { width: 390, height: 844 },
    { width: 320, height: 568 },
    { width: 1280, height: 800 },
  ];

  for (const vp of viewports) {
    await withPage(browser, { viewport: vp, mockClipboard: true }, async (page) => {
      await page.goto(`${baseUrl}/index.html#push`, { waitUntil: "networkidle" });

      await page.evaluate((date) => {
        localStorage.setItem(`gym-stuff:session:v1:push:${date}`, JSON.stringify({
          exercises: { "chest-press": { sets: [true], note: "x".repeat(500), weightKg: 80 } },
        }));
      }, getRelativeDateKey(-1));
      await page.reload();
      // 1. No horizontal overflow (idle)
      const idleOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.ok(
        idleOverflow.scrollWidth <= idleOverflow.innerWidth,
        `Viewport ${vp.width}x${vp.height} idle horizontal overflow: ${idleOverflow.scrollWidth} > ${idleOverflow.innerWidth}`,
      );

      // Measure compact .top-bar height before timer opens
      const topBarIdleHeight = await page
        .locator(".top-bar")
        .evaluate((el) => el.getBoundingClientRect().height);
      assert.ok(
        topBarIdleHeight <= 135,
        `Expected compact .top-bar <= 135px on ${vp.width}x${vp.height}, got ${topBarIdleHeight}`,
      );

      // Open rest timer -> verify zero overflow even at 320px and .top-bar height unchanged
      await page.locator(".exercise-card").first().locator(".set-btn").first().click();
      await page.locator("#rest-banner").waitFor({ state: "visible" });

      const timerOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.ok(
        timerOverflow.scrollWidth <= timerOverflow.innerWidth,
        `Viewport ${vp.width}x${vp.height} timer-open horizontal overflow: ${timerOverflow.scrollWidth} > ${timerOverflow.innerWidth}`,
      );

      const topBarTimerHeight = await page
        .locator(".top-bar")
        .evaluate((el) => el.getBoundingClientRect().height);
      assert.ok(
        Math.abs(topBarTimerHeight - topBarIdleHeight) <= 1,
        `Expected .top-bar height unchanged when rest timer opens (${topBarIdleHeight} vs ${topBarTimerHeight})`,
      );

      // 2. Minimum 44px touch targets on visible interactive controls
      const smallTargets = await page.evaluate(() => {
        const els = document.querySelectorAll(
          "button, a.youtube-link, input, textarea, summary, .program-tab",
        );
        const bad = [];
        for (const el of els) {
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || el.closest("[hidden]")) {
            continue;
          }
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          if (rect.height < 44 || rect.width < 44) {
            bad.push({
              tag: el.tagName,
              cls: el.className,
              id: el.id,
              text: (el.textContent || "").trim().slice(0, 30),
              height: rect.height,
              width: rect.width,
            });
          }
        }
        return bad;
      });
      assert.deepEqual(
        smallTargets,
        [],
        `Found interactive targets < 44px on ${vp.width}x${vp.height}: ${JSON.stringify(smallTargets)}`,
      );

      // 3. Visible :focus-visible ring on keyboard Tab navigation
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      const focusStyle = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const s = window.getComputedStyle(el);
        return {
          tag: el.tagName,
          outlineStyle: s.outlineStyle,
          outlineWidth: parseFloat(s.outlineWidth) || 0,
          boxShadow: s.boxShadow,
        };
      });
      assert.ok(focusStyle, "Expected Tab navigation to focus an interactive element");
      assert.ok(
        (focusStyle.outlineStyle !== "none" && focusStyle.outlineWidth >= 1) ||
          (focusStyle.boxShadow && focusStyle.boxShadow !== "none"),
        `Expected visible focus indicator, got ${JSON.stringify(focusStyle)}`,
      );

      // 4. WCAG AA contrast >= 4.5:1 on completed .set-btn and #copy-checkin-btn (idle & .is-copied)
      const checkContrast = async (selectors) => {
        const results = await page.evaluate((selectors) => {
          function parseRgba(str) {
            const m = str.match(/rgba?\(([^)]+)\)/);
            if (!m) return null;
            const parts = m[1].split(",").map((p) => parseFloat(p.trim()));
            return {
              r: parts[0],
              g: parts[1],
              b: parts[2],
              a: parts.length > 3 ? parts[3] : 1,
            };
          }
          function composite(fg, bg) {
            const a = fg.a;
            return {
              r: fg.r * a + bg.r * (1 - a),
              g: fg.g * a + bg.g * (1 - a),
              b: fg.b * a + bg.b * (1 - a),
              a: 1,
            };
          }
          function effectiveBg(el) {
            const chain = [];
            let cur = el;
            while (cur) {
              const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
              if (bg && bg.a > 0) chain.unshift(bg);
              cur = cur.parentElement;
            }
            let out = { r: 11, g: 13, b: 17, a: 1 };
            for (const layer of chain) {
              out = composite(layer, out);
            }
            return out;
          }
          function luminance(c) {
            const norm = [c.r, c.g, c.b].map((v) => {
              const s = v / 255;
              return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * norm[0] + 0.7152 * norm[1] + 0.0722 * norm[2];
          }
          function contrast(el) {
            const bg = effectiveBg(el);
            const fgRaw = parseRgba(window.getComputedStyle(el).color);
            const fg = composite(fgRaw, bg);
            const l1 = luminance(fg);
            const l2 = luminance(bg);
            return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          }

          return selectors.map((selector) => [selector, contrast(document.querySelector(selector))]);
        }, selectors);
        for (const [selector, ratio] of results) {
          assert.ok(ratio >= 4.5, `${selector} contrast was ${ratio.toFixed(2)} at ${vp.width}px`);
        }
      };
      await checkContrast([
        '.set-btn[aria-pressed="true"]', "#copy-checkin-btn", ".rep-input",
        ".last-session-chip", ".last-session-note",
      ]);
      await page.locator("#copy-checkin-btn").click();
      await checkContrast(["#copy-checkin-btn.is-copied"]);

      // 4b. Toast must NOT overlap #rest-banner when rest timer is running
      const toastVsBanner = await page.evaluate(() => {
        const toast = document.querySelector("#toast-region .toast");
        const banner = document.getElementById("rest-banner");
        if (!toast || !banner || banner.hidden) return null;
        const tr = toast.getBoundingClientRect();
        const br = banner.getBoundingClientRect();
        const overlaps =
          tr.left < br.right && tr.right > br.left && tr.top < br.bottom && tr.bottom > br.top;
        return {
          overlaps,
          toastBottom: Math.round(tr.bottom),
          bannerTop: Math.round(br.top),
        };
      });
      assert.ok(toastVsBanner, "Expected visible .toast and #rest-banner");
      assert.equal(
        toastVsBanner.overlaps,
        false,
        `Expected .toast not to overlap #rest-banner on ${vp.width}x${vp.height}: ${JSON.stringify(toastVsBanner)}`,
      );

      // 5. Adequate <main> bottom clearance above .bottom-dock with #rest-banner open
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(100);
      const clearance = await page.evaluate(() => {
        const dock = document.querySelector(".bottom-dock") || document.querySelector(".bottom-bar");
        const cards = document.querySelectorAll(".exercise-card");
        const lastCard = cards[cards.length - 1];
        const lastNote = lastCard?.querySelector(".note-input");
        if (!dock || !lastNote) return null;
        return {
          noteBottom: lastNote.getBoundingClientRect().bottom,
          dockTop: dock.getBoundingClientRect().top,
        };
      });
      assert.ok(clearance, "Expected .bottom-dock and last card .note-input");
      assert.ok(
        clearance.noteBottom <= clearance.dockTop + 1,
        `Last card control overlapped by .bottom-dock on ${vp.width}x${vp.height}: noteBottom=${clearance.noteBottom} > dockTop=${clearance.dockTop}`,
      );

      await page.locator("#history-btn").click();
      for (const tab of ["calendar", "history"]) {
        await page.locator(`#dialog-tab-${tab}`).click();
        const panel = page.locator(`#dialog-panel-${tab}`);
        await checkContrast([`#dialog-panel-${tab} .entry-copy-btn`]);
        const issues = await panel.evaluate((panel) => {
          const problems = [];
          for (const el of [document.documentElement, panel.closest("dialog"), panel]) {
            if (el.scrollWidth > el.clientWidth) problems.push([el.id, el.scrollWidth - el.clientWidth]);
          }
          for (const el of panel.closest("dialog").querySelectorAll("button")) {
            const rect = el.getBoundingClientRect();
            if (rect.height && (rect.height < 44 || rect.width < 44)) {
              problems.push([el.id || el.className, rect.width, rect.height]);
            }
          }
          return problems;
        });
        assert.deepEqual(issues, [], `${tab} at ${vp.width}px: ${JSON.stringify(issues)}`);
      }
    });
  }
}

async function testGroup8WorkoutCalendar(browser, baseUrl) {
  await withPage(browser, { viewport: { width: 320, height: 568 }, mockClipboard: true }, async (page) => {
    const todayKey = getLocalDateKey();
    const yesterdayKey = getRelativeDateKey(-1);

    // Seed a completed Pull session from yesterday
    await page.goto(`${baseUrl}/index.html#push`);
    await page.evaluate(
      ({ yKey }) => {
        const pullSession = {
          startedAt: `${yKey}T09:00:00.000Z`,
          completedAt: `${yKey}T09:50:00.000Z`,
          exercises: {
            "pulldown-pure": { weightKg: 45, sets: [true, true, true], note: "", videoMode: "primary" },
            "low-row-pure": { weightKg: 40, sets: [true, true, true], note: "", videoMode: "primary" },
            "row-pure-wide": { weightKg: 20, sets: [true, true, true], note: "", videoMode: "primary" },
            "reverse-pec-deck": { weightKg: 15, sets: [true, true, true], note: "", videoMode: "primary" },
            "ez-bar-curl": { weightKg: 10, sets: [true, true, true], note: "Felt strong", videoMode: "alt" },
          },
        };
        window.localStorage.setItem(
          `gym-stuff:session:v1:pull:${yKey}`,
          JSON.stringify(pullSession),
        );
      },
      { yKey: yesterdayKey },
    );

    await page.locator("#exercise-tricep-extension .set-btn").first().click();
    assert.equal(await page.locator(".program-tab.is-active .tab-badge").textContent(), "+1 opt");
    await page.locator("#exercise-tricep-extension .set-btn").first().click();

    // Start Push workout by completing 1 set -> should create an In Progress calendar entry
    await page.locator(".exercise-card").first().locator(".set-btn").first().click();

    const storedAfterStart = await page.evaluate((tKey) => {
      return JSON.parse(window.localStorage.getItem(`gym-stuff:session:v1:push:${tKey}`) || "null");
    }, todayKey);
    assert.ok(storedAfterStart?.startedAt, "Expected startedAt timestamp on first completed set");
    assert.equal(storedAfterStart?.completedAt, null, "Expected completedAt null before all core sets done");

    // Clicking #session-date-btn opens the dialog directly on the Calendar tab
    await page.locator("#session-date-btn").click();
    await page.locator("#history-dialog").waitFor({ state: "visible" });
    assert.equal(
      await page.locator("#dialog-tab-calendar").getAttribute("aria-selected"),
      "true",
    );
    await page.locator("#dialog-panel-calendar").waitFor({ state: "visible" });

    // Today's cell shows Push as started (in-progress)
    const todayCell = page.locator(`.calendar-day[data-date="${todayKey}"]`);
    assert.match((await todayCell.textContent()) || "", /Push/);
    assert.equal(await todayCell.locator(".cal-badge-push.is-started").count(), 1);
    const detailText = await page.locator("#calendar-day-detail").textContent();
    assert.match(detailText || "", /Push Session/);
    assert.match(detailText || "", /In Progress/);

    // Verify zero horizontal overflow on 320px viewport with Calendar open
    const overflow = await page.evaluate(() => {
      const dlg = document.getElementById("history-dialog");
      return {
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        dialogOverflow: dlg ? dlg.scrollWidth > dlg.clientWidth + 1 : false,
      };
    });
    assert.equal(overflow.docOverflow, false, "Expected no page overflow on 320px with calendar open");
    assert.equal(overflow.dialogOverflow, false, "Expected no dialog overflow on 320px with calendar open");

    const previousMonth = yesterdayKey.slice(0, 7) !== todayKey.slice(0, 7);
    if (previousMonth) await page.locator("#calendar-prev-btn").click();
    const yesterday = page.locator(`.calendar-day[data-date="${yesterdayKey}"]`);
    assert.equal(await yesterday.locator(".cal-badge-pull.is-completed").textContent(), "Pull✓");
    await yesterday.click();
    const detail = page.locator(".calendar-detail-card");
    assert.match(await detail.textContent(), /Pull Session.*Completed.*15\/15 core/);
    assert.match(await detail.textContent(), /\[Swap: Machine Preacher Curl\].*Felt strong/);
    await detail.locator(".entry-copy-btn").click();
    const copied = await page.evaluate(() => window.__copiedTexts.at(-1));
    assert.ok(copied.startsWith(`### ${yesterdayKey} - Pull Session (15/15 core sets)`));
    assert.match(copied, /\[Swap: Machine Preacher Curl\]: 3\/3 sets @ 10 kg — Felt strong/);
    assert.match(await page.locator("#dialog-feedback").textContent(), /Copied/);
    await page.locator("#dialog-tab-history").click();
    const pull = page.locator(".history-entry", { hasText: "Pull Session" });
    assert.match(await pull.textContent(), /\[Swap: Machine Preacher Curl\]/);
    await pull.locator(".entry-copy-btn").click();
    assert.deepEqual(await page.evaluate(() => window.__copiedTexts), [copied, copied]);
    assert.match(await page.locator("#dialog-feedback").textContent(), /Copied/);
    await page.locator("#dialog-tab-calendar").click();
    if (previousMonth) await page.locator("#calendar-today-btn").click();

    // Month navigation (prev -> shows Today button -> click Today returns)
    await page.locator("#calendar-prev-btn").click();
    await page.locator("#calendar-today-btn").waitFor({ state: "visible" });
    await page.locator("#calendar-today-btn").click();
    await page.locator("#calendar-today-btn").waitFor({ state: "hidden" });

    // Close dialog, complete ALL remaining core Push sets -> upgrades to Completed
    await page.keyboard.press("Escape");
    await page.locator("#history-dialog").waitFor({ state: "hidden" });

    const remainingCoreBtns = page.locator('.exercise-card:not(.is-optional) .set-btn[aria-pressed="false"]');
    const remainingCount = await remainingCoreBtns.count();
    assert.equal(remainingCount, 14);
    for (let i = 0; i < remainingCount; i += 1) {
      await remainingCoreBtns.first().click();
    }

    const storedAfterComplete = await page.evaluate((tKey) => {
      return JSON.parse(window.localStorage.getItem(`gym-stuff:session:v1:push:${tKey}`) || "null");
    }, todayKey);
    assert.ok(storedAfterComplete?.completedAt, "Expected completedAt timestamp once all core sets done");

    assert.equal(await page.locator("#sets-counter").textContent(), "15 / 15 sets");
    assert.equal(await page.locator('.is-optional .set-btn[aria-pressed="false"]').count(), 2);
    await page.locator("#filter-remaining-btn").click();
    assert.equal(await page.locator(".exercise-card").count(), 1);
    assert.match(await page.locator(".core-complete-note").textContent(), /optional finisher/);
    await page.reload();
    assert.equal(await page.locator("#sets-counter").textContent(), "15 / 15 sets");
    assert.equal(await page.locator('.is-optional .set-btn[aria-pressed="false"]').count(), 2);

    // Re-open Calendar -> Today's badge is now completed
    await page.locator("#session-date-btn").click();
    await page.locator("#dialog-panel-calendar").waitFor({ state: "visible" });
    assert.equal(await todayCell.locator(".cal-badge-push.is-completed").count(), 1);
    assert.match(await page.locator("#calendar-day-detail").textContent(), /Completed.*15\/15 core/);
    if (previousMonth) await page.locator("#calendar-prev-btn").click();
    assert.equal(await yesterday.locator(".cal-badge-pull.is-completed").count(), 1);
    await yesterday.click();
    assert.match(await detail.textContent(), /Pull Session.*Completed.*Felt strong/);
  });
  await withPage(browser, {}, async (page) => {
    await page.goto(`${baseUrl}/index.html#legs`);
    await page.locator(".note-input").first().fill("Check squat depth");
    await page.locator("#session-date-btn").click();
    assert.equal(await page.locator(".calendar-status-pill").textContent(), "Notes only");
    assert.match(await page.locator("#calendar-day-detail").textContent(), /Check squat depth/);
    assert.equal(await page.locator("#calendar-month-stats").textContent(), "0 workouts this month");
  });
}

function testGroup9AppleNote() {
  const run = (...args) => execFileSync(
    process.execPath, ["scripts/sync-apple-note.mjs", ...args],
    { cwd: ROOT_DIR, encoding: "utf8" },
  );
  assert.equal(run("--mode", "check").trim(), "OK: 3 programs, 18 exercises validated.");
  const html = run("--mode", "html", "--all", "--url", "https://example.org/?a=1&b=2");
  assert.equal(html.match(/<h3>/g)?.length, 18);
  for (const program of ["Push", "Pull", "Legs"]) {
    assert.ok(html.includes(`<h1>${program} Session</h1>`));
    assert.ok(html.includes(`href="https://example.org/?a=1&amp;b=2#${program.toLowerCase()}"`));
  }
  assert.match(html, /3 x 10-12 @ 60 kg · Rest 120s/);
  assert.match(html, /Swap: Incline Chest Press/);
  assert.match(html, /Seated Machine Ab Crunch \(Optional\)/);
  assert.match(html, /<ol>[\s\S]*<li>.*<\/li>[\s\S]*<\/ol>/);
  const pull = run("--mode", "html", "--program", "pull");
  assert.match(pull, /<h1>Pull Session<\/h1>/);
  assert.doesNotMatch(pull, /Push Session|Legs Session/);
}

async function main() {
  const { chromium } = await import(pathToFileURL(PLAYWRIGHT_PATH).href);
  const { server, baseUrl } = await startStaticServer();
  let browser;

  const tests = [
    ["1. Zero console/page errors across viewports", testGroup1RuntimeAndViewports],
    ["2. Program switching & deep linking", testGroup2ProgramSwitchingAndDeepLinking],
    ["3. Session persistence & sanitization", testGroup3SessionPersistenceAndSanitization],
    ["4. Rest timer state machine & controls", testGroup4RestTimerAndControls],
    ["5. Filtering, collapse, swap & video facade", testGroup5FilteringCollapseSwapVideo],
    ["6. Check-in, reps, History, JSON backup & Reset + Undo", testGroup6CheckinHistoryAndResetUndo],
    ["7. Layout & Accessibility invariants", testGroup7LayoutAndAccessibility],
    ["8. Workout calendar logging & lifecycle", testGroup8WorkoutCalendar],
    ["9. Apple Notes validation & HTML export", testGroup9AppleNote],
  ];

  let passed = 0;
  try {
    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
    });

    for (const [name, fn] of tests) {
      await fn(browser, baseUrl);
      passed += 1;
      console.log(`PASS ${name}`);
    }

    console.log(`\nAll ${passed}/${tests.length} verification groups passed.`);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error("\nVERIFICATION FAILED:\n", err);
  process.exit(1);
});
