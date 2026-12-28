import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router";
import { ChatRoute, CrisisAccessRoute } from "./routes";
import QueryProvider from "./providers/QueryProvider";
import I18nProvider from "./providers/I18nProvider";
import * as AuthModule from "./providers/AuthProvider";
import type { User } from "@supabase/supabase-js";

// Mock the chat stream to render chip buttons immediately
vi.mock("../shared/lib/api/chat", () => ({
  useChatStream: () => ({
    messages: [],
    isStreaming: false,
    isDegraded: false,
    isCrisis: false,
    error: null,
    sendMessage: vi.fn(),
    clearChat: vi.fn(),
  }),
}));

describe("Chat Chip Callbacks & Route Integration", { timeout: 30000 }, () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();

    const mockUser = { id: "user-test-uuid", email: "student@university.ac.in", is_anonymous: false } as User;
    vi.spyOn(AuthModule, "useAuth").mockReturnValue({
      user: mockUser,
      session: null,
      profile: { id: "user-test-uuid", role: "student", alias: "Student", locale: "en" },
      role: "student",
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    });
  });

  function renderWithRouter(initialEntry: string) {
    return render(
      <QueryProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route path="/chat" element={<ChatRoute />} />
              <Route path="/crisis" element={<div>Safety Plan Editor Landed</div>} />
              <Route path="/doctors" element={<div>Doctors Directory Landed</div>} />
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryProvider>
    );
  }

  it("opens the BreathingModal when the breathing exercise chip is clicked", async () => {
    renderWithRouter("/chat");

    const breathingChip = await screen.findByRole("button", { name: /breathing/i }, { timeout: 10000 });
    expect(breathingChip).toBeInTheDocument();

    fireEvent.click(breathingChip);

    expect(await screen.findByRole("dialog", { name: /4-7-8/i }, { timeout: 10000 })).toBeInTheDocument();
  });

  it("navigates to the Safety Plan editor (/crisis) when safety plan chip is clicked", async () => {
    renderWithRouter("/chat");

    const safetyPlanChip = await screen.findByRole("button", { name: /safety plan/i }, { timeout: 10000 });
    expect(safetyPlanChip).toBeInTheDocument();

    fireEvent.click(safetyPlanChip);

    expect(await screen.findByText("Safety Plan Editor Landed", {}, { timeout: 10000 })).toBeInTheDocument();
  });

  it("navigates to the Counsellor booking route (/doctors) when booking chip is clicked", async () => {
    renderWithRouter("/chat");

    const bookingChip = await screen.findByRole("button", { name: /suggest booking/i }, { timeout: 10000 });
    expect(bookingChip).toBeInTheDocument();

    fireEvent.click(bookingChip);

    expect(await screen.findByText("Doctors Directory Landed", {}, { timeout: 10000 })).toBeInTheDocument();
  });

  it("keeps /crisis and 24/7 helplines reachable when signed out", async () => {
    vi.spyOn(AuthModule, "useAuth").mockReturnValue({
      user: null,
      session: null,
      profile: null,
      role: null,
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    });

    render(
      <QueryProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={["/crisis"]}>
            <Routes>
              <Route path="/crisis" element={<CrisisAccessRoute />} />
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryProvider>
    );

    expect(await screen.findByLabelText(/Call Tele-MANAS at 14416/i)).toHaveAttribute("href", "tel:14416");
    expect(screen.getByLabelText(/Call KIRAN Helpline at 1800-599-0019/i)).toHaveAttribute("href", "tel:18005990019");
    expect(screen.getByLabelText(/Dial Emergency 112/i)).toHaveAttribute("href", "tel:112");
    expect(screen.getByTestId("plan-signed-out")).toBeInTheDocument();
  });
});
