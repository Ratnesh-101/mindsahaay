import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../shared/lib/supabase", async () => (await import("../journal/testSupport")).supabaseModule());

import { fake, resetFake, spyFetch } from "../journal/testSupport";
import { callFunction } from "./http";

beforeEach(() => {
  resetFake();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("callFunction", () => {
  it("sends the bearer token and a JSON body, and returns the parsed response", async () => {
    const spy = spyFetch(() => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await expect(callFunction("POST", "/appointments", { counsellorId: "c" })).resolves.toEqual({ ok: true });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://test.supabase.co/functions/v1/make-server-6534ec8c/appointments");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(init.body).toBe(JSON.stringify({ counsellorId: "c" }));
  });

  it("sends no body or content type for GET", async () => {
    const spy = spyFetch(() => new Response("{}", { status: 200 }));
    await callFunction("GET", "/institutions/i/analytics");
    const init = spy.mock.calls[0][1] as RequestInit;
    expect(init.body).toBeUndefined();
    expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  });

  it("maps HTTP errors to ApiError with the server message and status", async () => {
    spyFetch(() => new Response(JSON.stringify({ error: "Slot is already booked" }), { status: 409 }));
    await expect(callFunction("POST", "/appointments", {})).rejects.toMatchObject({ statusCode: 409, code: "CONFLICT", message: "Slot is already booked" });

    spyFetch(() => new Response("not json", { status: 403 }));
    await expect(callFunction("GET", "/x")).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });

    spyFetch(() => new Response("{}", { status: 500 }));
    await expect(callFunction("GET", "/x")).rejects.toMatchObject({ statusCode: 500, code: "REQUEST_FAILED" });
  });

  it("passes through structured server payload.code values when present", async () => {
    spyFetch(
      () =>
        new Response(JSON.stringify({ error: "Slot is already booked", code: "SLOT_ALREADY_BOOKED" }), {
          status: 409,
        }),
    );
    await expect(callFunction("POST", "/students/s-1/appointments", {})).rejects.toMatchObject({
      statusCode: 409,
      code: "SLOT_ALREADY_BOOKED",
      message: "Slot is already booked",
    });

    spyFetch(
      () =>
        new Response(
          JSON.stringify({
            error: "Appointment booking failed; no session was scheduled.",
            code: "APPOINTMENT_PERSISTENCE_FAILED",
          }),
          { status: 503 },
        ),
    );
    await expect(callFunction("POST", "/students/s-1/appointments", {})).rejects.toMatchObject({
      statusCode: 503,
      code: "APPOINTMENT_PERSISTENCE_FAILED",
      message: "Appointment booking failed; no session was scheduled.",
    });

    spyFetch(
      () =>
        new Response(
          JSON.stringify({
            error: "Video consultation service is not configured. Please use your backup meeting link or try again later.",
            code: "VIDEO_SERVICE_UNCONFIGURED",
          }),
          { status: 503 },
        ),
    );
    await expect(callFunction("POST", "/appointments/a-1/video-token", {})).rejects.toMatchObject({
      statusCode: 503,
      code: "VIDEO_SERVICE_UNCONFIGURED",
    });

    spyFetch(
      () =>
        new Response(JSON.stringify({ error: "Demo accounts cannot book.", code: "DEMO_ACCOUNT_RESTRICTED" }), {
          status: 403,
        }),
    );
    await expect(callFunction("POST", "/appointments", {})).rejects.toMatchObject({
      statusCode: 403,
      code: "DEMO_ACCOUNT_RESTRICTED",
    });

    spyFetch(() => new Response(JSON.stringify({ error: "Blank code", code: "   " }), { status: 503 }));
    await expect(callFunction("POST", "/appointments/a-1/video-token", {})).rejects.toMatchObject({
      statusCode: 503,
      code: "REQUEST_FAILED",
    });
  });

  it("maps network failures to NetworkError", async () => {
    spyFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(callFunction("GET", "/x")).rejects.toMatchObject({ name: "NetworkError", statusCode: 503 });
  });

  it("requires a signed-in session", async () => {
    fake.signedIn = false;
    await expect(callFunction("GET", "/x")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });
});
