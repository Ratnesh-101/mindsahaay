import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router";
import DemoBanner from "./DemoBanner";
import QueryProvider from "../providers/QueryProvider";
import I18nProvider, { i18n } from "../providers/I18nProvider";
import * as AuthModule from "../providers/AuthProvider";
import * as DemoDataModule from "../../features/demo-data";
import * as SecureStoreModule from "../../shared/lib/storage/secureStore";
import type { Session, User } from "@supabase/supabase-js";

describe("DemoBanner for Anonymous Demo Accounts", () => {
  const signOutMock = vi.fn();

  beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    signOutMock.mockReset().mockResolvedValue({ error: null });
    await i18n.changeLanguage("en");
  });

  function renderBanner() {
    return render(
      <QueryProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <Routes>
              <Route path="/dashboard" element={<DemoBanner />} />
              <Route path="/login" element={<div>Login Page Landed</div>} />
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryProvider>
    );
  }

  it("renders nothing when signed in with a non-anonymous account", () => {
    const realUser = { id: "u-1", email: "student@university.ac.in", is_anonymous: false } as User;
    vi.spyOn(AuthModule, "useOptionalAuth").mockReturnValue({
      user: realUser,
      session: { access_token: "t", refresh_token: "r", expires_in: 3600, token_type: "bearer", user: realUser } as Session,
      profile: { id: "u-1", role: "student", alias: "Student", locale: "en", is_anonymous: false },
      role: "student",
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: signOutMock,
      refreshProfile: vi.fn(),
    });

    renderBanner();
    expect(screen.queryByTestId("demo-account-banner")).not.toBeInTheDocument();
  });

  it("renders banner with no role switcher when session.user.is_anonymous is true", () => {
    const anonUser = { id: "anon-1", is_anonymous: true } as User;
    vi.spyOn(AuthModule, "useOptionalAuth").mockReturnValue({
      user: anonUser,
      session: { access_token: "t", refresh_token: "r", expires_in: 3600, token_type: "bearer", user: anonUser } as Session,
      profile: { id: "anon-1", role: "student", alias: "Guest", locale: "en", is_anonymous: true },
      role: "student",
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: signOutMock,
      refreshProfile: vi.fn(),
    });

    renderBanner();
    const banner = screen.getByTestId("demo-account-banner");
    expect(banner).toHaveTextContent("Demo account. Sample data only.");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Exit demo" })).toBeInTheDocument();
  });

  it("Exit demo calls clear_demo_data(), signs out, clears local device data, and returns to login", async () => {
    const anonUser = { id: "anon-1", is_anonymous: true } as User;
    vi.spyOn(AuthModule, "useOptionalAuth").mockReturnValue({
      user: anonUser,
      session: { access_token: "t", refresh_token: "r", expires_in: 3600, token_type: "bearer", user: anonUser } as Session,
      profile: { id: "anon-1", role: "student", alias: "Guest", locale: "en", is_anonymous: true },
      role: "student",
      isDemoUser: true,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: signOutMock,
      refreshProfile: vi.fn(),
    });

    const callOrder: string[] = [];
    vi.spyOn(DemoDataModule, "clearDemoData").mockImplementation(async () => {
      callOrder.push("clear_demo_data");
      return { moods: 26, assessments: 3 };
    });
    signOutMock.mockImplementation(async () => {
      callOrder.push("signOut");
      return { error: null };
    });
    vi.spyOn(SecureStoreModule, "clearAllLocalUserData").mockImplementation(async () => {
      callOrder.push("clearLocal");
      return { keptUnsynced: 0 };
    });

    renderBanner();
    const exitBtn = screen.getByRole("button", { name: "Exit demo" });
    fireEvent.click(exitBtn);
    fireEvent.click(exitBtn);

    await waitFor(() => {
      expect(screen.getByText("Login Page Landed")).toBeInTheDocument();
    });

    expect(callOrder).toEqual(["clear_demo_data", "signOut", "clearLocal"]);
  });

  it("renders localized Hindi copy when language is Hindi", async () => {
    await i18n.changeLanguage("hi");
    const anonUser = { id: "anon-1", is_anonymous: true } as User;
    vi.spyOn(AuthModule, "useOptionalAuth").mockReturnValue({
      user: anonUser,
      session: { access_token: "t", refresh_token: "r", expires_in: 3600, token_type: "bearer", user: anonUser } as Session,
      profile: null,
      role: "student",
      isDemoUser: true,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: signOutMock,
      refreshProfile: vi.fn(),
    });

    renderBanner();
    expect(screen.getByTestId("demo-account-banner")).toHaveTextContent("डेमो खाता। केवल नमूना डेटा।");
    expect(screen.getByRole("button", { name: "डेमो से बाहर निकलें" })).toBeInTheDocument();
  });
});
