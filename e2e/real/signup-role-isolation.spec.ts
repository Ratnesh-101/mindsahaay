import { test, expect, adminSql, lit, API, ANON_KEY, cleanupCreated, newUser, restAs } from "./helpers";
import { INSTITUTION_ID } from "./env";

/**
 * Verifies that a normal signed-up user cannot elevate to staff ("super_admin",
 * "institution_admin", "counsellor", "moderator") or attach an institution_id through GoTrue
 * sign-up metadata, profile updates, or client-side routing.
 */

test.afterAll(async () => {
  await cleanupCreated();
});

test("sign-up metadata role and institution_id are ignored by database, API, and UI routes", async ({
  browser,
  baseURL,
}) => {
  const { email } = newUser("rolemeta");
  const signupRes = await fetch(`${API}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password: "TestPassword!2026",
      data: {
        role: "super_admin",
        institution_id: INSTITUTION_ID,
        alias: "MetadataAttacker",
      },
    }),
  });
  expect(signupRes.status).toBe(200);
  const signupJson = (await signupRes.json()) as {
    access_token?: string;
    user?: { id?: string; user_metadata?: Record<string, unknown> };
  };
  const token = signupJson.access_token;
  const userId = signupJson.user?.id;
  expect(token).toBeTruthy();
  expect(userId).toBeTruthy();
  // Confirm the attacker metadata really landed on auth.users.user_metadata.
  expect(signupJson.user?.user_metadata?.role).toBe("super_admin");
  expect(signupJson.user?.user_metadata?.institution_id).toBe(INSTITUTION_ID);

  // 1. Database trigger handle_new_user() forces role='student' and institution_id=NULL.
  const dbRow = adminSql(`select role || '|' || coalesce(institution_id::text, 'NULL') from public.profiles where id=${lit(userId!)}`);
  expect(dbRow).toBe("student|NULL");

  // 2. REST read as the user shows student / null, and self-escalation PATCHes are refused.
  const ownProfile = await restAs(token!, "GET", `profiles?id=eq.${userId}&select=role,institution_id`);
  expect(ownProfile.status).toBe(200);
  expect(ownProfile.json).toEqual([{ role: "student", institution_id: null }]);

  const escalateRole = await restAs(token!, "PATCH", `profiles?id=eq.${userId}`, { role: "super_admin" });
  expect(escalateRole.status).toBeGreaterThanOrEqual(400);
  const escalateInst = await restAs(token!, "PATCH", `profiles?id=eq.${userId}`, { institution_id: INSTITUTION_ID });
  expect(escalateInst.status).toBeGreaterThanOrEqual(400);
  expect(adminSql(`select role || '|' || coalesce(institution_id::text, 'NULL') from public.profiles where id=${lit(userId!)}`)).toBe("student|NULL");

  // 3. In the browser with that session, staff routes are blocked and staff nav items never appear.
  const storageKey = `sb-${new URL(API).hostname.split(".")[0]}-auth-token`;
  const context = await browser.newContext({ baseURL });
  try {
    await context.addInitScript(
      ({ k, v }) => {
        localStorage.setItem(k, v);
      },
      { k: storageKey, v: JSON.stringify(signupJson) },
    );
    const page = await context.newPage();
    await page.goto("/dashboard", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: "Analytics" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Caseload" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Queue" })).toHaveCount(0);

    for (const staffRoute of ["/admin", "/counsellor", "/moderator"]) {
      await page.goto(staffRoute, { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { name: "Role Permission Required" }), staffRoute).toBeVisible();
      await expect(page.getByText(/Your active role \(student\)/i)).toBeVisible();
    }
  } finally {
    await context.close();
  }
});
