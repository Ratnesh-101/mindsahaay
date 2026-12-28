import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("../../shared/lib/supabase", async () => (await import("../journal/testSupport")).supabaseModule());

import CrisisPage from "./CrisisPage";
import QueryProvider from "../../app/providers/QueryProvider";
import I18nProvider from "../../app/providers/I18nProvider";
import * as AuthModule from "../../app/providers/AuthProvider";
import { clearSecureStoreMemory } from "../../shared/lib/storage/secureStore";
import { fake, resetFake } from "../journal/testSupport";

const onlineMock = vi.hoisted(() => ({ online: true }));
vi.mock("../../shared/lib/offline", () => ({
  useOnlineStatus: () => onlineMock.online,
}));

function renderCrisisPage() {
  return render(
    <QueryProvider>
      <I18nProvider>
        <CrisisPage />
      </I18nProvider>
    </QueryProvider>,
  );
}

describe("Crisis helplines", () => {
  beforeEach(() => {
    onlineMock.online = true;
    vi.restoreAllMocks();
    localStorage.clear();
    clearSecureStoreMemory();
    resetFake();
  });

  it("renders verified 24/7 crisis helplines with one-tap dialing", () => {
    renderCrisisPage();
    expect(screen.getByText(/Immediate 24\/7 National Crisis Helplines/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Call Tele-MANAS at 14416/i)).toHaveAttribute("href", "tel:14416");
    expect(screen.getByLabelText(/Call KIRAN Helpline at 1800-599-0019/i)).toHaveAttribute("href", "tel:18005990019");
    expect(screen.getByLabelText(/Dial Emergency 112/i)).toHaveAttribute("href", "tel:112");
  });

  it("shows when the helpline numbers were last verified and hides the offline note while online", () => {
    renderCrisisPage();
    expect(screen.getByTestId("helplines-verified")).toHaveTextContent(/Helpline numbers last verified 20 November 2026/);
    expect(screen.queryByTestId("crisis-offline-note")).toBeNull();
  });

  it("explains that the screen works without a connection when offline, numbers unchanged", () => {
    onlineMock.online = false;
    renderCrisisPage();
    expect(screen.getByTestId("crisis-offline-note")).toHaveTextContent(/works without a connection/i);
    expect(screen.getByLabelText(/Call Tele-MANAS at 14416/i)).toHaveAttribute("href", "tel:14416");
    expect(screen.getByLabelText(/Call KIRAN Helpline at 1800-599-0019/i)).toHaveAttribute("href", "tel:18005990019");
    expect(screen.getByLabelText(/Dial Emergency 112/i)).toHaveAttribute("href", "tel:112");
  });

  it("keeps the helplines visible even when the plan cannot be loaded", async () => {
    fake.failTables = ["safety_plans"];
    renderCrisisPage();
    expect(await screen.findByTestId("plan-load-error")).toHaveTextContent(/could not load your safety plan/i);
    expect(screen.getByLabelText(/Call Tele-MANAS at 14416/i)).toHaveAttribute("href", "tel:14416");
  });
});

describe("Safety plan for a real account (saved to the backend)", { timeout: 30000 }, () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    clearSecureStoreMemory();
    resetFake();
  });

  it("a brand-new account sees an empty plan with an honest hint, never invented people or places", async () => {
    renderCrisisPage();
    expect(await screen.findByLabelText("Warning sign 1", {}, { timeout: 10000 })).toHaveValue("");
    expect(screen.getByLabelText("Coping strategy 1")).toHaveValue("");
    expect(screen.getByLabelText("Contact 1 Name")).toHaveValue("");
    expect(screen.getByLabelText("Reason for living 1")).toHaveValue("");
    expect(screen.getByTestId("plan-empty-hint")).toHaveTextContent(/Nothing is saved yet/);
    expect(document.body.textContent).not.toMatch(/Kabir|Priya|Ananya|98765/);
  });

  it("saves the plan, confirms only after the backend accepted it, and shows it again after a reload", async () => {
    const first = renderCrisisPage();
    fireEvent.change(await screen.findByLabelText("Warning sign 1", {}, { timeout: 10000 }), { target: { value: "Cannot sleep before vivas" } });
    fireEvent.click(screen.getByRole("button", { name: /\+ Add another warning sign/i }));
    fireEvent.change(screen.getByLabelText("Warning sign 2"), { target: { value: "Skipping meals" } });
    fireEvent.change(screen.getByLabelText("Contact 1 Name"), { target: { value: "Meera" } });
    fireEvent.change(screen.getByLabelText("Contact 1 Phone"), { target: { value: "+91 90000 00000" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Safety Plan/i }));

    expect(await screen.findByText(/Safety plan saved to your account/, {}, { timeout: 10000 })).toBeInTheDocument();
    const rows = fake.tables.safety_plans;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ student_id: "user-1", warning_signs: ["Cannot sleep before vivas", "Skipping meals"] });
    first.unmount();

    renderCrisisPage();
    expect(await screen.findByDisplayValue("Cannot sleep before vivas", {}, { timeout: 10000 })).toBeInTheDocument();
    expect(screen.getByDisplayValue("Skipping meals")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Meera")).toBeInTheDocument();
  });

  it("when the save fails: role=alert, no success message, and the typed plan stays on screen", async () => {
    renderCrisisPage();
    fireEvent.change(await screen.findByLabelText("Warning sign 1", {}, { timeout: 10000 }), { target: { value: "Racing thoughts at 2 AM" } });
    fake.failTables = ["safety_plans"];
    fireEvent.click(screen.getByRole("button", { name: /Save Safety Plan/i }));

    expect(await screen.findByRole("alert", {}, { timeout: 10000 })).toHaveTextContent(/could not save your safety plan/i);
    expect(screen.queryByText(/saved to your account/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Warning sign 1")).toHaveValue("Racing thoughts at 2 AM");
    expect(fake.tables.safety_plans ?? []).toHaveLength(0);
  });

  it("an encrypted plan stays hidden after a reload until the passphrase is entered, then it decrypts", async () => {
    const first = renderCrisisPage();
    fireEvent.change(await screen.findByLabelText("Warning sign 1", {}, { timeout: 10000 }), { target: { value: "Intrusive thought spikes" } });
    fireEvent.click(screen.getByLabelText(/Enable Zero-Knowledge AES-256-GCM Encryption/i));
    fireEvent.change(screen.getByLabelText(/Encryption Passphrase/i), { target: { value: "plan-passphrase-2026" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Safety Plan/i }));
    expect(await screen.findByText(/Safety plan saved to your account/, {}, { timeout: 10000 })).toBeInTheDocument();
    expect(JSON.stringify(fake.tables.safety_plans[0])).not.toContain("Intrusive");
    first.unmount();

    renderCrisisPage();
    expect(await screen.findByTestId("plan-locked", {}, { timeout: 10000 })).toHaveTextContent(/Nothing has been lost/);
    expect(screen.queryByLabelText("Warning sign 1")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Safety plan passphrase"), { target: { value: "wrong passphrase" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock plan" }));
    expect(await screen.findByRole("alert", {}, { timeout: 10000 })).toHaveTextContent(/did not open your plan/);

    fireEvent.change(screen.getByLabelText("Safety plan passphrase"), { target: { value: "plan-passphrase-2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock plan" }));
    expect(await screen.findByDisplayValue("Intrusive thought spikes", {}, { timeout: 10000 })).toBeInTheDocument();
  });

  it("asks for a passphrase instead of claiming success when encryption is on but empty", async () => {
    renderCrisisPage();
    fireEvent.change(await screen.findByLabelText("Warning sign 1", {}, { timeout: 10000 }), { target: { value: "x" } });
    fireEvent.click(screen.getByLabelText(/Enable Zero-Knowledge AES-256-GCM Encryption/i));
    fireEvent.click(screen.getByRole("button", { name: /Save Safety Plan/i }));
    expect(await screen.findByRole("alert", {}, { timeout: 10000 })).toHaveTextContent(/Enter a passphrase/);
    expect(fake.tables.safety_plans ?? []).toHaveLength(0);
  });
});

describe("Safety plan when signed out", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetFake();
  });

  it("shows 24/7 helplines without error and notes signing in for a saved plan", () => {
    vi.spyOn(AuthModule, "useOptionalAuth").mockReturnValue({
      user: null,
      session: null,
      profile: null,
      role: null,
      loading: false,
      error: null,
      signInWithEmail: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    });

    renderCrisisPage();
    expect(screen.getByTestId("plan-signed-out")).toBeInTheDocument();
    expect(screen.queryByTestId("plan-load-error")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Call Tele-MANAS at 14416/i)).toHaveAttribute("href", "tel:14416");
    expect(screen.getByLabelText(/Call KIRAN Helpline at 1800-599-0019/i)).toHaveAttribute("href", "tel:18005990019");
    expect(screen.getByLabelText(/Dial Emergency 112/i)).toHaveAttribute("href", "tel:112");
  });
});
