import React from "react";
import { HELPLINES } from "../../shared/lib/pwa/helplines";
import Icon from "../../shared/ui/Icon";

/**
 * Rendered when Supabase environment variables are missing. Keeps 24/7 crisis helplines visible
 * and actionable instead of crashing on module import.
 */
export default function SupabaseConfigError() {
  return (
    <main
      id="main-content"
      className="min-h-screen bg-[var(--canvas)] px-5 py-12 text-[var(--ink)]"
      role="main"
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <section className="panel" role="alert" aria-labelledby="supabase-config-title">
          <div className="flex items-start gap-3">
            <span className="soft-icon mint">
              <Icon name="shield" size={20} />
            </span>
            <div>
              <span className="eyebrow green">CONFIGURATION REQUIRED</span>
              <h1 id="supabase-config-title" className="mt-1 text-2xl font-bold">
                Backend connection is not configured
              </h1>
              <p className="muted mt-2 text-sm leading-relaxed">
                MindSahaay cannot connect to authentication or storage because{" "}
                <code>VITE_SUPABASE_URL</code> or <code>VITE_SUPABASE_ANON_KEY</code> is missing from the
                environment configuration.
              </p>
              <p className="muted mt-2 text-xs leading-relaxed">
                Add valid credentials to your <code>.env</code> or <code>.env.local</code> file (see{" "}
                <code>.env.example</code>) and reload the app.
              </p>
            </div>
          </div>
        </section>

        <section
          className="panel"
          style={{ borderLeft: "4px solid var(--danger)" }}
          aria-labelledby="config-helplines-title"
        >
          <h2 id="config-helplines-title" className="text-lg font-bold" style={{ color: "var(--danger)" }}>
            24/7 Confidential Crisis Helplines
          </h2>
          <p className="muted mt-1 text-sm">
            If you need immediate support, these free national helplines work without an account or backend:
          </p>
          <ul className="sos-hotline-list m-0 mt-4 list-none p-0">
            {HELPLINES.map((h) => (
              <li
                key={h.id}
                className="sos-item"
                style={{ background: "var(--canvas)", borderColor: "var(--danger)" }}
              >
                <div>
                  <strong className="text-base">{h.name}</strong>
                  <p className="text-xs">24/7 Toll-Free Crisis Support</p>
                </div>
                <a
                  href={h.tel}
                  className="sos-call-btn"
                  aria-label={`Call ${h.name} at ${h.number}`}
                >
                  <Icon name="phone" size={15} /> {h.number}
                </a>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
