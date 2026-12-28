import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// Provide neutral local defaults in unit tests when .env is absent so MSW-backed Supabase client tests run.
if (!import.meta.env.VITE_SUPABASE_URL) {
  vi.stubEnv("VITE_SUPABASE_URL", "https://localhost.supabase.co");
}
if (!import.meta.env.VITE_SUPABASE_ANON_KEY) {
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-anon-key");
}

afterEach(() => {
  cleanup();
});

// jsdom does not implement matchMedia; components that read theme or
// reduced-motion preferences need a stub.
if (typeof window !== "undefined" && !window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}
