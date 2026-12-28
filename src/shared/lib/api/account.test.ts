import React from "react";
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter, Route, Routes } from "react-router";
import { exportStudentData, deleteStudentAccount } from "./account";
import { ApiError, AuthRequiredError, ValidationError } from "./errors";
import { supabase, FUNCTIONS_BASE_URL } from "../supabase";
import { testServer, mockSession, MOCK_USER_ID } from "./testMocks";
import Settings from "../../../features/settings/Settings";
import QueryProvider from "../../../app/providers/QueryProvider";
import I18nProvider from "../../../app/providers/I18nProvider";
import * as AuthModule from "../../../app/providers/AuthProvider";
import * as SecureStoreModule from "../storage/secureStore";
import * as ConsentsApiModule from "./consents";
import type { User } from "@supabase/supabase-js";

beforeAll(() => testServer.listen());
afterEach(() => {
  testServer.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => testServer.close());

describe("account API module (DPDP Act 2023 Portability & Right to Erasure)", () => {
  it("throws AuthRequiredError if student is unauthenticated", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(exportStudentData()).rejects.toThrow(AuthRequiredError);
    await expect(deleteStudentAccount()).rejects.toThrow(AuthRequiredError);
  });

  it("exports machine-readable JSON copy of all user data (DPDP Act compliance)", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });

    const exportBundle = await exportStudentData();
    expect(exportBundle).toBeDefined();
    expect(exportBundle.metadata).toBeDefined();
    expect(exportBundle.metadata.regulations).toContain("DPDP Act 2023");
    expect(exportBundle.metadata.studentId).toBe(MOCK_USER_ID);
    expect(exportBundle).toHaveProperty("moods");
    expect(exportBundle).toHaveProperty("assessments");
    expect(exportBundle).toHaveProperty("journals");
    expect(exportBundle).toHaveProperty("consents");
  });

  it("permanently erases student account and signs out (DPDP Right to Erasure)", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });

    const signoutSpy = vi.spyOn(supabase.auth, "signOut").mockResolvedValue({ error: null });

    const result = await deleteStudentAccount();
    expect(result.success).toBe(true);
    expect(result.erasedAt).toBeDefined();
    expect(signoutSpy).toHaveBeenCalledTimes(1);
  });

  it("exports all 14 DPDP sections including encrypted-only ciphertexts without plaintext leakage", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });

    testServer.use(
      http.get(`${FUNCTIONS_BASE_URL}/me/export`, () =>
        HttpResponse.json({
          metadata: {
            platform: "MindSahaay",
            exportedAt: "2026-12-08T10:00:00Z",
            regulations: "India DPDP Act 2023 & Mental Healthcare Act 2017",
            studentId: MOCK_USER_ID,
          },
          profile: { id: MOCK_USER_ID, role: "student", alias: "Aarav" },
          consents: [{ id: "c1", purpose: "data_processing", consented: true }],
          moods: [{ id: "m1", mood: "Calm", score: 7 }],
          assessments: [{ id: "a1", instrument: "phq4", severity: "normal" }],
          journals: [{ id: "j1", ciphertext: "ct-j", iv: "iv-j", salt: "salt-j" }],
          thoughtRecords: [{ id: "tr1", ciphertext: "ct-tr", iv: "iv-tr", salt: "salt-tr" }],
          safetyPlan: { student_id: MOCK_USER_ID, warning_signs: ["sleep"] },
          appointments: [{ id: "apt1", status: "scheduled" }],
          careShares: [{ id: "cs1", share_type: "summary" }],
          auditLogs: [{ id: "al1", action: "DPDP_DATA_EXPORT" }],
          encryptedBlobs: [{ slot: "slot-1", ciphertext: "ct-b", iv: "iv-b", salt: "salt-b" }],
          chatSessions: [{ id: "chat-s1" }],
          chatMessages: [{ id: "cm1", ciphertext: "ct-m", iv: "iv-m", salt: "salt-m" }],
        }),
      ),
    );

    const bundle = await exportStudentData();
    expect(bundle.thoughtRecords).toHaveLength(1);
    expect(bundle.careShares).toHaveLength(1);
    expect(bundle.auditLogs).toHaveLength(1);
    expect(bundle.encryptedBlobs).toHaveLength(1);
    expect(bundle.chatSessions).toHaveLength(1);
    expect(bundle.chatMessages).toHaveLength(1);
    expect(bundle.journals[0]).not.toHaveProperty("plaintext");
    expect(bundle.thoughtRecords?.[0]).not.toHaveProperty("plaintext");
    expect(bundle.encryptedBlobs?.[0]).not.toHaveProperty("plaintext");
    expect(bundle.chatMessages?.[0]).not.toHaveProperty("plaintext");
  });

  it("throws ValidationError loudly instead of silent partial fallback when export shape mismatches", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });
    const fromSpy = vi.spyOn(supabase, "from");

    testServer.use(
      http.get(`${FUNCTIONS_BASE_URL}/me/export`, () =>
        HttpResponse.json({
          exportMetadata: { dataSubjectId: MOCK_USER_ID },
          moodEntries: [],
        }),
      ),
    );

    await expect(exportStudentData()).rejects.toThrow(ValidationError);
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("throws ApiError loudly when GET /me/export returns HTTP 500 without falling back", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });
    const fromSpy = vi.spyOn(supabase, "from");

    testServer.use(
      http.get(`${FUNCTIONS_BASE_URL}/me/export`, () =>
        HttpResponse.json({ error: "Export query failed", code: "EXPORT_FAILED" }, { status: 500 }),
      ),
    );

    await expect(exportStudentData()).rejects.toBeInstanceOf(ApiError);
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("fails loudly without deleting profile or signing out when DELETE /me fails on server", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });
    const fromSpy = vi.spyOn(supabase, "from");
    const signoutSpy = vi.spyOn(supabase.auth, "signOut").mockResolvedValue({ error: null });

    testServer.use(
      http.delete(`${FUNCTIONS_BASE_URL}/me`, () =>
        HttpResponse.json({ error: "Auth erasure failed", code: "AUTH_DELETE_FAILED" }, { status: 500 }),
      ),
    );

    await expect(deleteStudentAccount()).rejects.toMatchObject({
      statusCode: 500,
      code: "AUTH_DELETE_FAILED",
    });
    expect(fromSpy).not.toHaveBeenCalled();
    expect(signoutSpy).not.toHaveBeenCalled();
  });

  it("fails loudly when DELETE /me is unreachable over network without deleting profile", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });
    const fromSpy = vi.spyOn(supabase, "from");
    const signoutSpy = vi.spyOn(supabase.auth, "signOut").mockResolvedValue({ error: null });

    testServer.use(http.delete(`${FUNCTIONS_BASE_URL}/me`, () => HttpResponse.error()));

    await expect(deleteStudentAccount()).rejects.toMatchObject({
      statusCode: 503,
      code: "ACCOUNT_DELETE_UNREACHABLE",
    });
    expect(fromSpy).not.toHaveBeenCalled();
    expect(signoutSpy).not.toHaveBeenCalled();
  });

  it("Settings keeps local data and outbox intact and displays visible error when server delete returns 500", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });
    const mockUser = { id: MOCK_USER_ID, email: "student@university.ac.in", is_anonymous: false } as User;
    const mockSignOut = vi.fn().mockResolvedValue({ error: null });
    vi.spyOn(AuthModule, "useAuth").mockReturnValue({
      user: mockUser,
      session: mockSession,
      profile: { id: MOCK_USER_ID, role: "student", alias: "Student", locale: "en", is_anonymous: false },
      role: "student",
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: mockSignOut,
      refreshProfile: vi.fn(),
    });
    vi.spyOn(ConsentsApiModule, "fetchConsentLedger").mockResolvedValue([]);
    const clearAllSpy = vi.spyOn(SecureStoreModule, "clearAllLocalUserData");
    vi.spyOn(window, "alert").mockImplementation(() => {});
    localStorage.setItem("mindsahaay-outbox-pending", "encrypted-item");

    testServer.use(
      http.delete(`${FUNCTIONS_BASE_URL}/me`, () =>
        HttpResponse.json({ error: "Auth identity erasure failed", code: "AUTH_DELETE_FAILED" }, { status: 500 }),
      ),
    );

    render(
      React.createElement(
        QueryProvider,
        null,
        React.createElement(
          I18nProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ["/settings"] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: "/settings", element: React.createElement(Settings) }),
              React.createElement(Route, { path: "/goodbye", element: React.createElement("div", null, "Goodbye") }),
            ),
          ),
        ),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Permanently Erase All Data/i }));
    fireEvent.change(screen.getByLabelText(/Type DELETE to confirm:/i), { target: { value: "DELETE" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Irrevocable Erasure/i }));

    await waitFor(() => {
      expect(screen.getByTestId("delete-error-alert")).toHaveTextContent(/Auth identity erasure failed/i);
    });
    expect(clearAllSpy).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(localStorage.getItem("mindsahaay-outbox-pending")).toBe("encrypted-item");
    localStorage.removeItem("mindsahaay-outbox-pending");
  });
});
