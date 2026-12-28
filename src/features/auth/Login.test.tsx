import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router";
import Login from "./Login";
import QueryProvider from "../../app/providers/QueryProvider";
import I18nProvider, { i18n } from "../../app/providers/I18nProvider";
import * as AuthModule from "../../app/providers/AuthProvider";
import * as DemoDataModule from "../demo-data";
import * as SecureStoreModule from "../../shared/lib/storage/secureStore";
import { supabase } from "../../shared/lib/supabase";
import type { AuthResponse, Session, User } from "@supabase/supabase-js";

describe("Login Authentication & Backend Demo Flow", () => {
  const signInWithEmailMock = vi.fn();
  const signInWithGoogleMock = vi.fn();
  const signOutMock = vi.fn();

  beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    signInWithEmailMock.mockReset();
    signInWithGoogleMock.mockReset();
    signOutMock.mockReset().mockResolvedValue({ error: null });
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    await i18n.changeLanguage("en");

    vi.spyOn(AuthModule, "useAuth").mockReturnValue({
      user: null,
      session: null,
      profile: null,
      role: null,
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: signInWithEmailMock,
      signInWithGoogle: signInWithGoogleMock,
      signOut: signOutMock,
      refreshProfile: vi.fn(),
    });
  });

  function renderLogin() {
    return render(
      <QueryProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={["/login"]}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/dashboard" element={<div>Dashboard Landed</div>} />
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryProvider>
    );
  }

  it("renders 'Continue with Google' (matching visible text and accessible name), email magic link, single Demo button, and no Delhi University attribution", () => {
    renderLogin();

    const googleBtn = screen.getByRole("button", { name: "Continue with Google" });
    expect(googleBtn).toHaveTextContent("Continue with Google");
    expect(screen.queryByText(/Campus Google SSO/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/University or Personal Email/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Demo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /More Roles/i })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Delhi University");
  });

  it("submits magic link request via Supabase Auth and formats errors without mentioning Demo Mode", async () => {
    signInWithEmailMock.mockResolvedValueOnce({ error: null });
    renderLogin();

    const emailInput = screen.getByLabelText(/University or Personal Email/i);
    fireEvent.change(emailInput, { target: { value: "student@university.ac.in" } });
    fireEvent.click(screen.getByRole("button", { name: /Send Passwordless Magic Link/i }));

    expect(signInWithEmailMock).toHaveBeenCalledWith("student@university.ac.in");
    await waitFor(() => {
      expect(screen.getByText(/Magic Login Link Sent!/i)).toBeInTheDocument();
    });

    signInWithEmailMock.mockResolvedValueOnce({ error: new Error("SMTP rate limit") });
    fireEvent.click(screen.getByRole("button", { name: /Resend or try a different email/i }));
    fireEvent.change(screen.getByLabelText(/University or Personal Email/i), { target: { value: "student@university.ac.in" } });
    fireEvent.click(screen.getByRole("button", { name: /Send Passwordless Magic Link/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Unable to send magic link: SMTP rate limit");
    expect(alert.textContent).not.toMatch(/Demo Mode/i);
  });

  it("triggers Google sign-in and shows error without mentioning Demo Mode", async () => {
    signInWithGoogleMock.mockResolvedValue({ error: new Error("OAuth provider disabled") });
    renderLogin();

    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(signInWithGoogleMock).toHaveBeenCalled();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Unable to sign in with Google: OAuth provider disabled");
    expect(alert.textContent).not.toMatch(/Demo Mode/i);
  });

  it("calls signInAnonymously() then load_demo_data() then navigates to /dashboard on Demo click, preventing double clicks", async () => {
    let resolveAnon: ((v: AuthResponse) => void) | undefined;
    const anonSpy = vi.spyOn(supabase.auth, "signInAnonymously").mockImplementation(
      () =>
        new Promise<AuthResponse>((resolve) => {
          resolveAnon = resolve;
        }),
    );
    const loadSpy = vi.spyOn(DemoDataModule, "loadDemoData").mockResolvedValue({ moods: 26, assessments: 3 });

    renderLogin();
    const demoBtn = screen.getByRole("button", { name: "Demo" });
    fireEvent.click(demoBtn);
    fireEvent.click(demoBtn);

    expect(anonSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Starting demo/i })).toBeDisabled();

    const anonUser = { id: "anon-1", is_anonymous: true } as User;
    resolveAnon?.({
      data: {
        user: anonUser,
        session: { access_token: "tok", refresh_token: "ref", expires_in: 3600, token_type: "bearer", user: anonUser } as Session,
      },
      error: null,
    });

    await waitFor(() => {
      expect(loadSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Dashboard Landed")).toBeInTheDocument();
    });
  });

  it("cleans up the anonymous session if load_demo_data() fails (never leaves a half-signed-in state)", async () => {
    const anonUser = { id: "anon-half", is_anonymous: true } as User;
    vi.spyOn(supabase.auth, "signInAnonymously").mockResolvedValue({
      data: {
        user: anonUser,
        session: { access_token: "tok", refresh_token: "ref", expires_in: 3600, token_type: "bearer", user: anonUser } as Session,
      },
      error: null,
    });
    vi.spyOn(DemoDataModule, "loadDemoData").mockRejectedValue(new Error("RPC unavailable"));
    const clearSpy = vi.spyOn(SecureStoreModule, "clearAllLocalUserData").mockResolvedValue({ keptUnsynced: 0 });

    renderLogin();
    fireEvent.click(screen.getByRole("button", { name: "Demo" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/RPC unavailable/i);
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledWith({ discardOutbox: true });
    expect(screen.queryByText("Dashboard Landed")).not.toBeInTheDocument();
  });

  it("shows clear errors when anonymous sign-in is disabled or the device is offline", async () => {
    vi.spyOn(supabase.auth, "signInAnonymously").mockResolvedValue({
      data: { user: null, session: null },
      error: { name: "AuthApiError", message: "Anonymous sign-ins are disabled", status: 422 } as never,
    });

    renderLogin();
    fireEvent.click(screen.getByRole("button", { name: "Demo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Demo sign-in is currently disabled/i);

    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "Demo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/You appear to be offline/i);
  });

  it("never calls signInAnonymously when a real non-anonymous user is already signed in", () => {
    const realUser = { id: "real-1", email: "student@university.ac.in", is_anonymous: false } as User;
    vi.spyOn(AuthModule, "useAuth").mockReturnValue({
      user: realUser,
      session: { access_token: "tok", refresh_token: "ref", expires_in: 3600, token_type: "bearer", user: realUser } as Session,
      profile: { id: "real-1", role: "student", alias: "Student", locale: "en" },
      role: "student",
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: signInWithEmailMock,
      signInWithGoogle: signInWithGoogleMock,
      signOut: signOutMock,
      refreshProfile: vi.fn(),
    });

    const anonSpy = vi.spyOn(supabase.auth, "signInAnonymously");
    renderLogin();

    const demoBtn = screen.getByRole("button", { name: "Demo" });
    expect(demoBtn).toBeDisabled();
    fireEvent.click(demoBtn);
    expect(anonSpy).not.toHaveBeenCalled();
  });

  it("localizes Demo button to Hindi when language is Hindi", async () => {
    await i18n.changeLanguage("hi");
    renderLogin();
    expect(await screen.findByRole("button", { name: "डेमो" })).toBeInTheDocument();
  });
});
