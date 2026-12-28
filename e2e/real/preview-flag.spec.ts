import { test, expect, adminSql, lit, API, ANON_KEY, FUNCTIONS_SLUG } from "./helpers";

/**
 * One-click backend Demo ("Demo" button on /login):
 * - Signs in anonymously (Supabase `is_anonymous: true`), calls `load_demo_data()`, and shows the
 *   persistent "Demo account. Sample data only." banner.
 * - Displays the database-backed demo moods and screenings (never fabricated client-side data).
 * - Does not leak into a fresh browser context.
 * - Surfaces clear UI (and backend 403) refusals for community posting, booking, and AI chat.
 * - "Exit demo" clears demo rows from the database, signs out, and returns to /login.
 */

const createdAnonIds: string[] = [];

function cleanupAnon(id: string) {
  if (!id) return;
  adminSql(`delete from auth.users where id = ${lit(id)};`);
}

test.afterAll(() => {
  for (const id of createdAnonIds.splice(0)) {
    try {
      cleanupAnon(id);
    } catch {
      /* best effort */
    }
  }
});

function readSessionFromStorage(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
    if (!key) return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as {
      access_token?: string;
      user?: { id?: string; is_anonymous?: boolean };
    };
  });
}

test("Demo button signs in anonymously, loads DB demo data, enforces refusals, isolates contexts, and Exit demo cleans up", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL });
  let anonId = "";

  try {
    const page = await context.newPage();
    await page.goto("/login", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: /^Demo$/ })).toBeVisible();
    await expect(page.getByTestId("demo-account-banner")).toHaveCount(0);

    // 1. Click "Demo" -> anonymous sign-in + load_demo_data() -> /dashboard.
    await page.getByRole("button", { name: /^Demo$/ }).click();
    await page.waitForURL(/\/dashboard$/, { timeout: 30_000 });
    await expect(page.getByTestId("demo-account-banner")).toContainText("Demo account. Sample data only.", {
      timeout: 15_000,
    });

    const session = await readSessionFromStorage(page);
    expect(session?.access_token).toBeTruthy();
    expect(session?.user?.is_anonymous).toBe(true);
    anonId = session?.user?.id || "";
    expect(anonId).not.toBe("");
    createdAnonIds.push(anonId);
    const token = session!.access_token!;

    // Verify DB identity & loaded demo rows.
    expect(adminSql(`select is_anonymous from auth.users where id=${lit(anonId)}`)).toBe("t");
    expect(adminSql(`select is_anonymous from public.profiles where id=${lit(anonId)}`)).toBe("t");
    expect(adminSql(`select role from public.profiles where id=${lit(anonId)}`)).toBe("student");
    expect(adminSql(`select count(*) from public.mood_entries where student_id=${lit(anonId)} and is_demo`)).toBe("26");
    expect(adminSql(`select count(*) from public.assessments where student_id=${lit(anonId)} and is_demo`)).toBe("3");

    // 2. Demo moods and screenings appear in the UI from the database.
    await expect(page.getByTestId("dashboard-empty-state")).toHaveCount(0);
    await expect(page.getByText(/Includes demo data/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/26 Mood check-ins saved/i)).toBeVisible();
    await expect(page.getByText(/(PHQ9|GAD7|PHQ4) Screening/i).first()).toBeVisible();

    await page.goto("/insights", { waitUntil: "networkidle" });
    await expect(page.getByText("Includes demo data").first()).toBeVisible();

    await page.goto("/mood", { waitUntil: "networkidle" });
    await page.getByText("View accessible data table alternative").click();
    await expect(page.getByTestId("demo-badge").first()).toHaveText("Demo");

    await page.goto("/assessment", { waitUntil: "networkidle" });
    await expect(page.getByText("Your Past Screenings")).toBeVisible();
    await expect(page.getByText(/(PHQ9|GAD7|PHQ4) · Score/i).first()).toBeVisible();

    // Reload keeps the anonymous demo session.
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("demo-account-banner")).toBeVisible({ timeout: 15_000 });

    // 3. A brand-new browser context is NOT in demo.
    const fresh = await browser.newContext({ baseURL });
    try {
      const freshPage = await fresh.newPage();
      await freshPage.goto("/dashboard", { waitUntil: "networkidle" });
      await expect(freshPage).toHaveURL(/\/login/, { timeout: 15_000 });
      await expect(freshPage.getByTestId("demo-account-banner")).toHaveCount(0);
    } finally {
      await fresh.close();
    }

    // 4. Demo user is refused in the UI (with explicit reasons) and at the backend when trying to
    // use AI chat, book an appointment, or post in community circles.
    await page.goto("/chat", { waitUntil: "networkidle" });
    await expect(page.getByTestId("chat-demo-disabled")).toBeVisible();
    await expect(page.getByLabel("Message for MindMate")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
    const chatRes = await fetch(`${API}/functions/v1/${FUNCTIONS_SLUG}/chat/stream`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    expect(chatRes.status).toBe(403);
    expect(((await chatRes.json()) as { code?: string }).code).toBe("DEMO_ACCOUNT_RESTRICTED");

    await page.goto("/doctors", { waitUntil: "networkidle" });
    await expect(page.getByTestId("doctors-demo-disabled")).toBeVisible();
    await expect(page.getByRole("button", { name: /Book appointment/i })).toBeDisabled();
    await expect(page.locator("#booking-notes")).toBeDisabled();
    const bookRes = await fetch(`${API}/functions/v1/${FUNCTIONS_SLUG}/appointments`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ counsellorId: "30000000-0000-0000-0000-000000000001" }),
    });
    expect(bookRes.status).toBe(403);
    expect(((await bookRes.json()) as { code?: string }).code).toBe("DEMO_ACCOUNT_RESTRICTED");

    await page.goto("/stories", { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: "Campus Peer Circles" }).click();
    await expect(page.getByTestId("community-demo-disabled").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Join circle/i }).first()).toBeDisabled();
    const openCircleBtn = page.getByRole("button", { name: /^Open /i }).first();
    if ((await openCircleBtn.count()) > 0) {
      await openCircleBtn.click();
      await expect(page.getByText(/Posting and reporting in circles are disabled in demo accounts/i)).toBeVisible();
    }
    const modRes = await fetch(`${API}/functions/v1/${FUNCTIONS_SLUG}/moderation/classify`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Test", content: "Hello", circleId: "60000000-0000-0000-0000-000000000001" }),
    });
    expect(modRes.status).toBe(403);
    expect(((await modRes.json()) as { code?: string }).code).toBe("DEMO_ACCOUNT_RESTRICTED");

    // 5. "Exit demo" clears demo rows from the database, signs out, and returns to /login.
    await page.getByRole("button", { name: "Exit demo" }).click();
    await page.waitForURL(/\/login$/, { timeout: 20_000 });
    await expect(page.getByTestId("demo-account-banner")).toHaveCount(0);
    expect(await readSessionFromStorage(page)).toBeNull();
    await expect
      .poll(() => Number(adminSql(`select count(*) from public.mood_entries where student_id=${lit(anonId)}`)))
      .toBe(0);
    await expect
      .poll(() => Number(adminSql(`select count(*) from public.assessments where student_id=${lit(anonId)}`)))
      .toBe(0);

    await page.goto("/dashboard", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
  } finally {
    await context.close();
    if (anonId) cleanupAnon(anonId);
  }
});

test("legacy localStorage preview keys do not bypass auth or activate demo mode", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    await context.addInitScript(() => {
      localStorage.setItem("mindsahaay_demo_mode", "true");
      localStorage.setItem("mindsahaay_demo_role", "counsellor");
    });
    const page = await context.newPage();
    await page.goto("/dashboard", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
    await expect(page.getByTestId("demo-account-banner")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
