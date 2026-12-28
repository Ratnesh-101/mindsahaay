import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import Settings from "./Settings";
import QueryProvider from "../../app/providers/QueryProvider";
import I18nProvider from "../../app/providers/I18nProvider";
import * as AuthModule from "../../app/providers/AuthProvider";
import type { Session, User } from "@supabase/supabase-js";

describe("Settings DemoDataPanel visibility", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  function renderSettings() {
    return render(
      <QueryProvider>
        <I18nProvider>
          <MemoryRouter>
            <Settings />
          </MemoryRouter>
        </I18nProvider>
      </QueryProvider>,
    );
  }

  it("renders Demo data panel only for anonymous demo users", () => {
    const anonUser = { id: "anon-u", is_anonymous: true } as User;
    vi.spyOn(AuthModule, "useAuth").mockReturnValue({
      user: anonUser,
      session: { access_token: "t", refresh_token: "r", expires_in: 3600, token_type: "bearer", user: anonUser } as Session,
      profile: { id: "anon-u", role: "student", alias: "Demo", locale: "en", is_anonymous: true },
      role: "student",
      isDemoUser: true,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    } as unknown as ReturnType<typeof AuthModule.useAuth>);

    renderSettings();
    expect(screen.getByRole("heading", { name: "Demo data" })).toBeInTheDocument();
  });

  it("hides Demo data panel for non-anonymous real student accounts", () => {
    const realUser = { id: "real-u", email: "s@university.ac.in", is_anonymous: false } as User;
    vi.spyOn(AuthModule, "useAuth").mockReturnValue({
      user: realUser,
      session: { access_token: "t", refresh_token: "r", expires_in: 3600, token_type: "bearer", user: realUser } as Session,
      profile: { id: "real-u", role: "student", alias: "Student", locale: "en", is_anonymous: false },
      role: "student",
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    } as unknown as ReturnType<typeof AuthModule.useAuth>);

    renderSettings();
    expect(screen.queryByRole("heading", { name: "Demo data" })).not.toBeInTheDocument();
  });
});
