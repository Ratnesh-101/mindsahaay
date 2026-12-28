import { test as base, expect, type Page, type Route } from "@playwright/test";

export const MAIN_ROUTES = [
  "/dashboard",
  "/mood",
  "/assessment",
  "/chat",
  "/journal",
  "/doctors",
  "/stories",
  "/insights",
  "/crisis",
  "/consent",
  "/settings",
] as const;

export const SOS_NAME = /24\/7 Emergency Crisis Helplines/i;

export const MOCK_SUPABASE_URL = "https://e2e-mock.supabase.co";
export const MOCK_STORAGE_KEY = "sb-e2e-mock-auth-token";

export interface MockSupabaseOptions {
  authenticated?: boolean;
  isAnonymous?: boolean;
  alias?: string;
}

interface MockUser {
  id: string;
  aud: string;
  role: string;
  email?: string;
  is_anonymous: boolean;
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface MockSession {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  expires_at: number;
  refresh_token: string;
  user: MockUser;
}

function makeJwt(userId: string, isAnonymous: boolean): string {
  const b64url = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  const header = b64url({ alg: "HS256", typ: "JWT" });
  const payload = b64url({
    sub: userId,
    role: "authenticated",
    aud: "authenticated",
    is_anonymous: isAnonymous,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  return `${header}.${payload}.e2e-mock-signature`;
}

function makeSession(opts: { id: string; isAnonymous: boolean; email?: string }): MockSession {
  const now = new Date().toISOString();
  const user: MockUser = {
    id: opts.id,
    aud: "authenticated",
    role: "authenticated",
    ...(opts.email ? { email: opts.email } : {}),
    is_anonymous: opts.isAnonymous,
    app_metadata: {
      provider: opts.isAnonymous ? "anonymous" : "email",
      providers: [opts.isAnonymous ? "anonymous" : "email"],
    },
    user_metadata: {},
    created_at: now,
    updated_at: now,
  };
  return {
    access_token: makeJwt(opts.id, opts.isAnonymous),
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: `mock-refresh-${opts.id}`,
    user,
  };
}

function buildSampleDemoMoods(studentId: string) {
  const labels = ["Okay", "Good", "Great", "Low", "Okay", "Good"] as const;
  const scores = [6, 8, 9, 4, 6, 8] as const;
  const now = Date.now();
  return Array.from({ length: 26 }, (_, i) => ({
    id: `demo-mood-${i + 1}`,
    student_id: studentId,
    mood: labels[i % labels.length],
    score: scores[i % scores.length],
    tags: ["Sample"],
    notes: null,
    created_at: new Date(now - i * 24 * 60 * 60 * 1000).toISOString(),
    is_demo: true,
  }));
}

function buildSampleDemoAssessments(studentId: string) {
  const now = Date.now();
  return [
    {
      id: "demo-assess-1",
      student_id: studentId,
      instrument: "phq9",
      answers: [1, 1, 0, 1, 0, 1, 0, 0, 0],
      total: 4,
      severity: "minimal",
      item9_flag: false,
      completed_at: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
      created_at: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
      metadata: {},
      is_demo: true,
    },
    {
      id: "demo-assess-2",
      student_id: studentId,
      instrument: "gad7",
      answers: [1, 1, 1, 1, 0, 1, 0],
      total: 5,
      severity: "mild",
      item9_flag: false,
      completed_at: new Date(now - 9 * 24 * 60 * 60 * 1000).toISOString(),
      created_at: new Date(now - 9 * 24 * 60 * 60 * 1000).toISOString(),
      metadata: {},
      is_demo: true,
    },
    {
      id: "demo-assess-3",
      student_id: studentId,
      instrument: "phq4",
      answers: [1, 0, 1, 0],
      total: 2,
      severity: "normal",
      item9_flag: false,
      completed_at: new Date(now - 16 * 24 * 60 * 60 * 1000).toISOString(),
      created_at: new Date(now - 16 * 24 * 60 * 60 * 1000).toISOString(),
      metadata: {},
      is_demo: true,
    },
  ];
}

function parseEqFilter(url: URL, col: string): string | null {
  const raw = url.searchParams.get(col);
  if (!raw || !raw.startsWith("eq.")) return null;
  return raw.slice(3);
}

function applyBasicFilters(rows: Record<string, unknown>[], url: URL): Record<string, unknown>[] {
  let out = rows;
  for (const [key, raw] of url.searchParams.entries()) {
    if (["select", "order", "limit", "offset", "on_conflict"].includes(key)) continue;
    if (raw.startsWith("eq.")) {
      const target = raw.slice(3);
      out = out.filter((r) => {
        const v = r[key];
        if (target === "true") return v === true;
        if (target === "false") return v === false;
        return String(v ?? "") === target;
      });
    }
  }
  return out;
}

const installedPages = new WeakSet<Page>();

/**
 * Installs Playwright route interception for all Supabase Auth, PostgREST, RPC, and Edge
 * Function calls made by the browser. Optionally seeds a localStorage session once per page tab
 * (using window.name so signOut / erasure genuinely clears it and survives reloads unauthenticated).
 */
export async function setupMockSupabase(
  page: Page,
  options: MockSupabaseOptions = {},
): Promise<void> {
  const authenticated = options.authenticated ?? true;
  const isAnonymous = options.isAnonymous ?? false;
  const alias = options.alias ?? (isAnonymous ? "Demo User" : "Test Student");

  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;
  const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const futureEndIso = new Date(Date.now() + 25 * 60 * 60 * 1000).toISOString();
  const nowIso = new Date().toISOString();

  let activeSession: MockSession | null = authenticated
    ? makeSession({
        id: isAnonymous ? "00000000-0000-4000-8000-0000000000de" : "00000000-0000-4000-8000-000000000001",
        isAnonymous,
        email: isAnonymous ? undefined : "student@university.ac.in",
      })
    : null;

  const tables: Record<string, Record<string, unknown>[]> = {
    profiles: activeSession
      ? [
          {
            id: activeSession.user.id,
            role: "student",
            alias,
            locale: "en",
            institution_id: null,
            is_anonymous: isAnonymous,
            checkback_opt_out: false,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ]
      : [],
    mood_entries: [],
    assessments: [],
    consents: [],
    safety_plans: [],
    journal_entries: [],
    counsellors: [
      {
        id: "counsellor-1",
        specializations: ["Anxiety", "Academic Stress"],
        bio: "Confidential student counsellor.",
        institution_id: null,
        verified: true,
        profiles: { alias: "Dr. Meera Nair" },
      },
    ],
    availability_slots: [
      {
        id: "slot-1",
        counsellor_id: "counsellor-1",
        start_time: futureIso,
        end_time: futureEndIso,
        is_booked: false,
      },
    ],
    appointments: [],
    notifications: [],
    circles: [
      {
        id: "circle-1",
        name: "Exam Calm",
        slug: "exam-calm",
        description: "Peer support during exams and deadlines.",
        category: "Exams & Burnout",
        is_private: false,
      },
    ],
    circle_members: [],
    posts: [
      {
        id: "post-1",
        circle_id: "circle-1",
        title: "Five slow breaths helped before my lab viva",
        content: "Stepping outside for five minutes of slow breathing helped steady my nerves.",
        is_anonymous: true,
        likes_count: 2,
        moderation_status: "approved",
        created_at: nowIso,
      },
    ],
    reports: [],
    risk_events: [],
    risk_queue: [],
    risk_checkback_prompts: [],
    risk_checkbacks: [],
    care_shares: [],
    institutions: [],
    chat_sessions: [],
    chat_messages: [],
    encrypted_blobs: [],
  };

  if (authenticated && activeSession) {
    await page.addInitScript(
      ({ storageKey, sessionJson }) => {
        if (!window.name.includes("__e2e_auth_seeded__")) {
          window.name += "__e2e_auth_seeded__";
          localStorage.setItem(storageKey, sessionJson);
        }
      },
      { storageKey: MOCK_STORAGE_KEY, sessionJson: JSON.stringify(activeSession) },
    );
  }

  if (installedPages.has(page)) {
    await page.unroute(`${MOCK_SUPABASE_URL}/**`);
  }
  installedPages.add(page);

  await page.route(`${MOCK_SUPABASE_URL}/**`, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();
    const accept = req.headers()["accept"] || "";
    const wantsObject = accept.includes("application/vnd.pgrst.object+json");

    const jsonReply = (status: number, body: unknown, extraHeaders: Record<string, string> = {}) =>
      route.fulfill({
        status,
        headers: {
          "content-type": wantsObject && status < 400
            ? "application/vnd.pgrst.object+json; charset=utf-8"
            : "application/json; charset=utf-8",
          "access-control-allow-origin": "*",
          "access-control-expose-headers": "content-range",
          ...extraHeaders,
        },
        body: body === undefined ? "" : JSON.stringify(body),
      });

    if (method === "OPTIONS") {
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    }

    // ---- Auth endpoints ----
    if (pathname.startsWith("/auth/v1/")) {
      if (pathname === "/auth/v1/signup" && method === "POST") {
        const anonId = "00000000-0000-4000-8000-0000000000de";
        activeSession = makeSession({ id: anonId, isAnonymous: true });
        tables.profiles = [
          {
            id: anonId,
            role: "student",
            alias: "Demo User",
            locale: "en",
            institution_id: null,
            is_anonymous: true,
            checkback_opt_out: false,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ];
        return jsonReply(200, activeSession);
      }

      if (pathname === "/auth/v1/token" && method === "POST") {
        if (!activeSession) return jsonReply(400, { error: "invalid_grant", error_description: "No session" });
        return jsonReply(200, activeSession);
      }

      if (pathname === "/auth/v1/user") {
        if (!activeSession) return jsonReply(401, { message: "JWT missing" });
        if (method === "PUT") {
          const patch = req.postDataJSON() as { data?: Record<string, unknown> } | null;
          if (patch?.data) {
            activeSession.user.user_metadata = { ...activeSession.user.user_metadata, ...patch.data };
          }
          return jsonReply(200, activeSession.user);
        }
        return jsonReply(200, activeSession.user);
      }

      if (pathname === "/auth/v1/logout" && method === "POST") {
        activeSession = null;
        return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
      }

      return jsonReply(200, {});
    }

    // ---- RPC endpoints ----
    if (pathname.startsWith("/rest/v1/rpc/")) {
      const rpcName = pathname.replace("/rest/v1/rpc/", "");
      const uid = activeSession?.user.id ?? "00000000-0000-4000-8000-0000000000de";

      if (rpcName === "load_demo_data") {
        const existingMoods = tables.mood_entries.filter((m) => m.is_demo === true).length;
        const existingAssessments = tables.assessments.filter((a) => a.is_demo === true).length;
        if (existingMoods === 0) {
          tables.mood_entries.unshift(...buildSampleDemoMoods(uid));
        }
        if (existingAssessments === 0) {
          tables.assessments.unshift(...buildSampleDemoAssessments(uid));
        }
        return jsonReply(200, { moods: 26, assessments: 3 });
      }

      if (rpcName === "clear_demo_data") {
        const beforeMoods = tables.mood_entries.length;
        const beforeAssessments = tables.assessments.length;
        tables.mood_entries = tables.mood_entries.filter((m) => m.is_demo !== true);
        tables.assessments = tables.assessments.filter((a) => a.is_demo !== true);
        return jsonReply(200, {
          moods: beforeMoods - tables.mood_entries.length,
          assessments: beforeAssessments - tables.assessments.length,
        });
      }

      if (rpcName === "put_blob") {
        return jsonReply(200, { ok: true, version: 1 });
      }

      return jsonReply(200, {});
    }

    // ---- PostgREST table endpoints ----
    if (pathname.startsWith("/rest/v1/")) {
      const table = pathname.replace("/rest/v1/", "");
      const rows = tables[table] ?? [];

      if (method === "HEAD" || method === "GET") {
        const filtered = applyBasicFilters(rows, url);
        const range = filtered.length > 0 ? `0-${filtered.length - 1}/${filtered.length}` : "*/0";
        if (method === "HEAD") {
          return route.fulfill({
            status: 200,
            headers: {
              "content-range": range,
              "access-control-allow-origin": "*",
              "access-control-expose-headers": "content-range",
            },
            body: "",
          });
        }
        if (wantsObject) {
          if (filtered.length === 0) {
            return jsonReply(406, {
              code: "PGRST116",
              details: "The result contains 0 rows",
              hint: null,
              message: "JSON object requested, multiple (or no) rows returned",
            });
          }
          return jsonReply(200, filtered[0], { "content-range": range });
        }
        return jsonReply(200, filtered, { "content-range": range });
      }

      if (method === "POST") {
        const body = req.postDataJSON() as Record<string, unknown> | Record<string, unknown>[] | null;
        const items = Array.isArray(body) ? body : body ? [body] : [];
        const inserted = items.map((item) => {
          const row: Record<string, unknown> = {
            id: item.id ?? nextId(table),
            created_at: item.created_at ?? new Date().toISOString(),
            ...item,
          };
          if (table === "safety_plans") {
            const idx = tables.safety_plans.findIndex((p) => p.student_id === row.student_id);
            if (idx >= 0) tables.safety_plans[idx] = row;
            else tables.safety_plans.push(row);
          } else {
            rows.unshift(row);
          }
          return row;
        });
        return jsonReply(201, wantsObject ? inserted[0] ?? null : inserted);
      }

      if (method === "PATCH") {
        const patch = (req.postDataJSON() as Record<string, unknown>) || {};
        const filtered = applyBasicFilters(rows, url);
        for (const row of filtered) {
          Object.assign(row, patch, { updated_at: new Date().toISOString() });
        }
        return jsonReply(200, wantsObject ? filtered[0] ?? null : filtered);
      }

      if (method === "DELETE") {
        const idEq = parseEqFilter(url, "id");
        if (table === "profiles") {
          tables.profiles = [];
          activeSession = null;
          return jsonReply(200, []);
        }
        if (idEq) {
          tables[table] = rows.filter((r) => String(r.id) !== idEq);
        }
        return jsonReply(200, []);
      }
    }

    // ---- Edge Function endpoints ----
    if (pathname.startsWith("/functions/v1/")) {
      const fnPath = pathname.replace(/^\/functions\/v1\/[^/]+/, "");

      if (fnPath === "/chat/config" && method === "GET") {
        return jsonReply(200, { provider: "mock", dataTier: "standard" });
      }

      if (fnPath === "/chat/stream" && method === "POST") {
        if (activeSession?.user.is_anonymous) {
          return jsonReply(403, {
            error: "MindMate AI chat is disabled for demo accounts.",
            code: "DEMO_ACCOUNT_RESTRICTED",
            demoRestricted: true,
          });
        }
        return route.fulfill({
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            "access-control-allow-origin": "*",
          },
          body: 'data: {"token":"I hear you. Let us take one slow breath together."}\n\ndata: {"content":"I hear you. Let us take one slow breath together.","isCrisis":false}\n\ndata: [DONE]\n\n',
        });
      }

      if (fnPath === "/assessments" && method === "POST") {
        const payload = (req.postDataJSON() as { instrument?: string; answers?: number[] }) || {};
        const answers = Array.isArray(payload.answers) ? payload.answers : [];
        const total = answers.reduce((a, b) => a + b, 0);
        const item9 = payload.instrument === "phq9" && (answers[8] ?? 0) > 0;
        const row = {
          id: nextId("assessment"),
          student_id: activeSession?.user.id ?? "student",
          instrument: payload.instrument ?? "phq9",
          answers,
          total,
          severity: total >= 15 ? "moderately severe" : total >= 10 ? "moderate" : total >= 5 ? "mild" : "minimal",
          item9_flag: item9,
          crisis: item9,
          completed_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        };
        tables.assessments.unshift(row);
        return jsonReply(200, { success: true, assessment: row });
      }

      if (fnPath === "/me/export" && method === "GET") {
        return jsonReply(200, {
          metadata: {
            platform: "MindSahaay Student Wellbeing",
            exportedAt: new Date().toISOString(),
            regulations: "India DPDP Act 2023 & Mental Healthcare Act 2017",
            studentId: activeSession?.user.id ?? "student",
          },
          profile: tables.profiles[0] ?? null,
          consents: tables.consents,
          moods: tables.mood_entries,
          assessments: tables.assessments,
          journals: tables.journal_entries,
          safetyPlan: tables.safety_plans[0] ?? null,
          appointments: tables.appointments,
        });
      }

      if (fnPath === "/me" && method === "DELETE") {
        return jsonReply(200, { success: true, erasedAt: new Date().toISOString() });
      }

      return jsonReply(200, {});
    }

    return jsonReply(200, {});
  });
}

/** Pre-sets theme so first paint is already light or dark. */
export async function setTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value) => {
    localStorage.setItem("mindsahaay-theme", value);
  }, theme);
}

/** Navigates to a route with mocked Supabase interception and an active student session by default. */
export async function gotoRoute(
  page: Page,
  path: string,
  options: MockSupabaseOptions = { authenticated: true },
) {
  await setupMockSupabase(page, options);
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#root")).not.toBeEmpty();
}

export const test = base;
export { expect };
