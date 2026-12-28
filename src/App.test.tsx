import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import App from "./App";

describe("App Root Component", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("mounts with all providers and renders application shell", async () => {
    render(<App />);

    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByText("Skip to main content")).toBeInTheDocument();
  });

  it("renders readable configuration screen with crisis helplines when Supabase is not configured", () => {
    render(<App supabaseConfigured={false} />);

    expect(screen.getByRole("alert")).toHaveTextContent(/Backend connection is not configured/i);
    expect(screen.getByText(/VITE_SUPABASE_URL/i)).toBeInTheDocument();
    expect(screen.getByText(/VITE_SUPABASE_ANON_KEY/i)).toBeInTheDocument();

    expect(screen.getByRole("link", { name: /Tele-MANAS.*14416/i })).toHaveAttribute("href", "tel:14416");
    expect(screen.getByRole("link", { name: /KIRAN.*1800-599-0019/i })).toHaveAttribute("href", "tel:18005990019");
    expect(screen.getByRole("link", { name: /112/i })).toHaveAttribute("href", "tel:112");
  });

  it("does not throw at module import when Supabase env vars are missing", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    vi.stubEnv("VITE_SUPABASE_PROJECT_ID", "");

    const supabaseMod = await import("./shared/lib/supabase");
    expect(supabaseMod.isSupabaseConfigured).toBe(false);
    await expect(supabaseMod.getSupabase()).rejects.toThrow(/Supabase is not configured/i);
  });
});
