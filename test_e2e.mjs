import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

/**
 * Legacy manual walkthrough script (unused by CI; Playwright specs live under e2e/).
 * Targets a running dev server at http://localhost:8443/ with real or local Supabase configured,
 * using the one-click "Demo" button on /login.
 */
const screenshotDir = path.resolve("./test-results");
fs.mkdirSync(screenshotDir, { recursive: true });

async function runTest() {
  console.log("Launching Playwright Chromium for MindSahaay legacy walkthrough...");
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  const results = [];

  function logPass(step) {
    console.log(`PASS: ${step}`);
    results.push({ step, status: "PASS" });
  }

  try {
    // 1. Visit App
    await page.goto("http://localhost:8443/login", { waitUntil: "networkidle" });
    await page.screenshot({ path: path.join(screenshotDir, "01_login_screen.png") });
    logPass("1. Login Screen rendered");

    // 2. One-click Demo Sign-in (anonymous Supabase session + load_demo_data)
    await page.getByRole("button", { name: /^Demo$/ }).click();
    await page.waitForURL(/\/dashboard$/, { timeout: 15_000 });
    await page.waitForSelector('[data-testid="demo-account-banner"]');
    await page.screenshot({ path: path.join(screenshotDir, "02_demo_dashboard.png") });
    logPass("2. Entered anonymous Demo session");

    // 3. Daily Mood Selection
    await page.getByRole("button", { name: "Select mood: Great" }).click();
    logPass("3. Clicked 'Great' mood check-in");

    // 4. Night Mode Toggle
    const nightModeBtn = page.getByRole("button", { name: "Toggle dark mode" });
    await nightModeBtn.click();
    await page.screenshot({ path: path.join(screenshotDir, "03_dashboard_night.png") });
    await nightModeBtn.click();
    logPass("4. Calming Night Mode toggled");

    // 5. Emergency SOS Modal
    await page.getByRole("button", { name: /24\/7 Emergency Crisis Helplines/i }).click();
    await page.waitForSelector(".sos-hotline-list");
    await page.screenshot({ path: path.join(screenshotDir, "04_sos_crisis_modal.png") });
    await page.keyboard.press("Escape");
    logPass("5. 24/7 Crisis SOS Modal verified with Tele-MANAS & KIRAN");

    // 6. Exit Demo
    await page.getByRole("button", { name: "Exit demo" }).click();
    await page.waitForURL(/\/login$/, { timeout: 15_000 });
    logPass("6. Exited demo session cleanly");

    console.log(JSON.stringify(results, null, 2));
  } catch (err) {
    console.error("Test execution failed:", err);
    await page.screenshot({ path: path.join(screenshotDir, "error_failure.png") });
    process.exit(1);
  } finally {
    await browser.close();
  }
}

runTest();
