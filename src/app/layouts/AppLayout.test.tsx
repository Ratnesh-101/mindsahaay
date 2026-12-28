import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import AppLayout from "./AppLayout";
import QueryProvider from "../providers/QueryProvider";
import I18nProvider from "../providers/I18nProvider";
import * as AuthProviderModule from "../providers/AuthProvider";
import * as OfflineModule from "../../shared/lib/offline";
import * as ChatApiModule from "../../features/chat/api";
import * as NotificationsModule from "../../features/modals/notifications";

vi.mock("../../audio/EnhancedAudioEngine", () => ({
  audioEngine: {
    startRain: vi.fn(),
    startSingingBowl: vi.fn(),
    stop: vi.fn(),
  },
}));

describe("AppLayout Shell & Offline Wiring Contract", () => {
  const stopOutboxMock = vi.fn();
  let addEventListenerSpy: ReturnType<typeof vi.spyOn>;
  let removeEventListenerSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    stopOutboxMock.mockClear();

    addEventListenerSpy = vi.spyOn(window, "addEventListener");
    removeEventListenerSpy = vi.spyOn(window, "removeEventListener");

    vi.spyOn(OfflineModule, "initOutbox").mockReturnValue(stopOutboxMock);
    vi.spyOn(ChatApiModule, "warmCrisisConsentCache").mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  function mockAuth(value: AuthProviderModule.AuthContextValue) {
    vi.spyOn(AuthProviderModule, "useAuth").mockReturnValue(value);
    vi.spyOn(AuthProviderModule, "useOptionalAuth").mockReturnValue(value);
  }

  function renderLayout() {
    return render(
      <QueryProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <AppLayout />
          </MemoryRouter>
        </I18nProvider>
      </QueryProvider>
    );
  }

  it("starts the outbox and warms consent cache for a signed-in user, and cleans up on unmount", () => {
    mockAuth({
      user: { id: "student-user-999", email: "student@university.ac.in", is_anonymous: false } as unknown as AuthProviderModule.AuthContextValue["user"],
      session: null,
      profile: { id: "student-user-999", alias: "Priya", role: "student", locale: "en" },
      role: "student",
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    });

    const { unmount } = renderLayout();

    expect(OfflineModule.initOutbox).toHaveBeenCalledWith("student-user-999");
    expect(ChatApiModule.warmCrisisConsentCache).toHaveBeenCalled();
    expect(addEventListenerSpy).toHaveBeenCalledWith("online", expect.any(Function));

    unmount();

    expect(removeEventListenerSpy).toHaveBeenCalledWith("online", expect.any(Function));
    expect(stopOutboxMock).toHaveBeenCalled();
  });

  it("does not start outbox or warm consent cache for an anonymous demo user", () => {
    const anonUser = { id: "anon-demo-1", is_anonymous: true } as unknown as AuthProviderModule.AuthContextValue["user"];
    mockAuth({
      user: anonUser,
      session: { access_token: "t", refresh_token: "r", expires_in: 3600, token_type: "bearer", user: anonUser! },
      profile: { id: "anon-demo-1", alias: "Demo", role: "student", locale: "en", is_anonymous: true },
      role: "student",
      isDemoUser: true,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    });

    renderLayout();

    expect(OfflineModule.initOutbox).not.toHaveBeenCalled();
    expect(ChatApiModule.warmCrisisConsentCache).not.toHaveBeenCalled();
    expect(screen.getByTestId("demo-account-banner")).toHaveTextContent("Demo account. Sample data only.");
  });

  it("renders WCAG skip link and application layout shell without hardcoded university attributions", () => {
    mockAuth({
      user: { id: "student-1", email: "student@university.ac.in", is_anonymous: false } as unknown as AuthProviderModule.AuthContextValue["user"],
      session: null,
      profile: { id: "student-1", alias: "Student", role: "student", locale: "en" },
      role: "student",
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    });

    renderLayout();

    expect(screen.getByText("Skip to main content")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Delhi University");
    expect(screen.queryByTestId("demo-account-banner")).not.toBeInTheDocument();
  });

  it("lights up unread indicator and opens NotificationModal for handoff_offer, risk_overdue, and checkback_want_to_talk", async () => {
    mockAuth({
      user: { id: "user-1", email: "counsellor@university.ac.in", is_anonymous: false } as unknown as AuthProviderModule.AuthContextValue["user"],
      session: null,
      profile: { id: "user-1", alias: "Counsellor", role: "counsellor", locale: "en" },
      role: "counsellor",
      isDemoUser: false,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    });

    vi.spyOn(NotificationsModule, "fetchUserNotifications").mockResolvedValue([
      {
        id: "n-handoff",
        title: "Session Slot Offered",
        body: "Your counsellor has offered a consultation session slot.",
        type: "handoff_offer",
        createdAt: "2026-01-01T10:00:00Z",
        read: false,
      },
      {
        id: "n-overdue",
        title: "Overdue Risk Event",
        body: "A student risk event requires urgent follow-up.",
        type: "risk_overdue",
        createdAt: "2026-01-01T11:00:00Z",
        read: true,
      },
      {
        id: "n-checkback",
        title: "Check-back response received",
        body: "A student has requested follow-up support.",
        type: "checkback_want_to_talk",
        createdAt: "2026-01-01T12:00:00Z",
        read: true,
      },
    ]);

    renderLayout();

    const bellBtn = screen.getByRole("button", { name: "Notifications" });
    await waitFor(() => {
      expect(bellBtn.querySelector("span")).not.toBeNull();
    });

    fireEvent.click(bellBtn);
    const dialog = await screen.findByRole("dialog", { name: "Notifications" });
    expect(await within(dialog).findByText("Session Slot Offered")).toBeInTheDocument();
    expect(within(dialog).getByText("Overdue Risk Event")).toBeInTheDocument();
    expect(within(dialog).getByText("Check-back response received")).toBeInTheDocument();
  });
});
