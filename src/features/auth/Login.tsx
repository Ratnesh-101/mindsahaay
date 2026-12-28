import React, { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../app/providers/AuthProvider";
import { supabase } from "../../shared/lib/supabase";
import { loadDemoData } from "../demo-data";
import { clearAllLocalUserData } from "../../shared/lib/storage/secureStore";
import Icon from "../../shared/ui/Icon";

interface LoginProps {
  openTerms?: () => void;
  openPrivacy?: () => void;
  openSos?: () => void;
}

export default function Login({
  openTerms = () => {},
  openPrivacy = () => {},
  openSos,
}: LoginProps) {
  const { t, i18n } = useTranslation();
  const { user, signInWithEmail, signInWithGoogle, signOut, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [magicLinkSent, setMagicLinkSent] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [demoStep, setDemoStep] = useState<"signing_in" | "loading_data" | null>(null);
  const demoLockRef = useRef(false);

  const isRealSignedInUser = Boolean(user && !user.is_anonymous);
  const demoBusy = demoStep !== null;
  const isHindi = (i18n.language || "en").startsWith("hi");

  const handleMagicLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !email.includes("@")) {
      setAuthError("Please enter a valid university or personal email address.");
      return;
    }

    setIsSubmitting(true);
    setAuthError(null);

    const { error } = await signInWithEmail(email);
    setIsSubmitting(false);

    if (error) {
      setAuthError(`Unable to send magic link: ${error.message}`);
    } else {
      setMagicLinkSent(true);
    }
  };

  const handleGoogleSignIn = async () => {
    setIsSubmitting(true);
    setAuthError(null);
    const { error } = await signInWithGoogle();
    setIsSubmitting(false);
    if (error) {
      setAuthError(`Unable to sign in with Google: ${error.message}`);
    }
  };

  const handleStartDemo = async () => {
    if (demoLockRef.current || demoBusy || isSubmitting) return;

    if (user && !user.is_anonymous) {
      setAuthError(
        t(
          "auth.demoRealUserError",
          "You are already signed in with an account. Sign out before starting a demo session.",
        ),
      );
      return;
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setAuthError(
        t(
          "auth.demoOfflineError",
          "You appear to be offline. Connect to the internet to start a demo session, or call a 24/7 crisis helpline above.",
        ),
      );
      return;
    }

    demoLockRef.current = true;
    setAuthError(null);
    setDemoStep("signing_in");

    let createdAnonSession = false;
    try {
      if (!user?.is_anonymous) {
        const { data, error } = await supabase.auth.signInAnonymously();
        if (error) {
          const msg = error.message || "Request failed";
          const isDisabled = /anonymous.*disabled|signups?\s+not\s+allowed|disabled/i.test(msg);
          setAuthError(
            isDisabled
              ? t(
                  "auth.demoDisabledError",
                  "Demo sign-in is currently disabled on the server. Please sign in with Google or an email link.",
                )
              : t("auth.demoSignInError", {
                  message: msg,
                  defaultValue: `Unable to start demo session: ${msg}`,
                }),
          );
          return;
        }
        if (!data?.session && !data?.user) {
          setAuthError(
            t("auth.demoSignInError", {
              message: "No session was returned.",
              defaultValue: "Unable to start demo session: No session was returned.",
            }),
          );
          return;
        }
        createdAnonSession = true;
      }

      setDemoStep("loading_data");
      await loadDemoData();
      navigate("/dashboard", { replace: true });
    } catch (err) {
      if (createdAnonSession) {
        try {
          await signOut();
        } catch {
          // Ensure local device state is wiped even if signOut fails.
        }
        await clearAllLocalUserData({ discardOutbox: true });
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setAuthError(
          t(
            "auth.demoOfflineError",
            "You appear to be offline. Connect to the internet to start a demo session, or call a 24/7 crisis helpline above.",
          ),
        );
      } else {
        const message = err instanceof Error && err.message ? err.message : "";
        setAuthError(
          message
            ? t("auth.demoLoadError", {
                message,
                defaultValue: `Could not load sample demo data (${message}). Please try again.`,
              })
            : t(
                "auth.demoLoadGenericError",
                "Could not load sample demo data. Please try again.",
              ),
        );
      }
    } finally {
      demoLockRef.current = false;
      setDemoStep(null);
    }
  };

  const demoButtonLabel =
    demoStep === "signing_in"
      ? t("auth.demoStarting", isHindi ? "डेमो शुरू हो रहा है…" : "Starting demo…")
      : demoStep === "loading_data"
        ? t("auth.demoLoadingData", isHindi ? "नमूना डेटा लोड हो रहा है…" : "Loading sample data…")
        : t("auth.demoButton", isHindi ? "डेमो" : "Demo");

  return (
    <main className="login-shell">
      {/* Top right persistent SOS Crisis button (WCAG 3.2.6) */}
      <div style={{ position: "fixed", top: 20, right: 24, zIndex: 50, display: "flex", gap: 10 }}>
        {openSos ? (
          <button
            type="button"
            className="sos-trigger-btn"
            onClick={openSos}
            title="24/7 National Emergency Helplines"
            aria-label="SOS Helpline - 24/7 Emergency Crisis Helplines"
          >
            <Icon name="phone" size={15} /> SOS Helpline
          </button>
        ) : (
          <a
            href="tel:14416"
            className="sos-trigger-btn"
            title="24/7 National Emergency Helplines"
            aria-label="SOS 14416: 24/7 Emergency Crisis Helplines - Dial 14416"
          >
            <Icon name="phone" size={15} /> SOS 14416
          </a>
        )}
      </div>

      <section className="login-story">
        <div className="brand brand-light">
          <span className="brand-mark"><Icon name="heart" /></span>
          <span>MindSahaay</span>
        </div>
        <div className="story-copy">
          <span className="eyebrow">A safer space for every student</span>
          <h1>Your mind matters.<br />{"Let's care for it."}</h1>
          <p>
            Private, confidential, and judgement-free mental health support designed for university life across India.
          </p>
          <div className="trust-row">
            <span><Icon name="shield" size={18} /> Confidential & Encrypted</span>
            <span><Icon name="clock" size={18} /> 24/7 Crisis Access</span>
          </div>
        </div>
        <div className="quote-card">
          <p>“Taking care of yourself is not a distraction from your education. It is the very foundation of it.”</p>
          <span>Student Wellness · Confidential Care</span>
        </div>
      </section>

      <section className="login-panel">
        <div className="login-box">
          <div className="mobile-brand brand">
            <span className="brand-mark"><Icon name="heart" /></span>
            <span>MindSahaay</span>
          </div>

          <span className="eyebrow green">SECURE SUPABASE AUTH</span>
          <h2>Continue your wellness journey</h2>
          <p className="muted">Sign in with your university credentials or an email magic link.</p>

          {/* Google Button */}
          <button
            type="button"
            className="social-btn"
            onClick={handleGoogleSignIn}
            disabled={isSubmitting || demoBusy || authLoading}
          >
            <span className="google-g" aria-hidden="true">G</span> Continue with Google
          </button>

          <div className="divider"><span>or sign in with passwordless magic link</span></div>

          {authError && (
            <div
              className="care-step"
              role="alert"
              style={{
                background: "color-mix(in oklch, var(--danger) 10%, var(--white))",
                borderColor: "var(--danger)",
                marginBottom: 16,
              }}
            >
              <span className="soft-icon" style={{ background: "var(--danger)", color: "#fff" }}>
                <Icon name="x" size={16} />
              </span>
              <p style={{ color: "var(--danger)", fontSize: 13, lineHeight: 1.4 }}>{authError}</p>
            </div>
          )}

          {demoBusy && (
            <p role="status" aria-live="polite" className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
              {demoButtonLabel}
            </p>
          )}

          {magicLinkSent ? (
            <div
              className="care-step"
              role="status"
              aria-live="polite"
              style={{ background: "var(--primary-soft)", borderColor: "var(--primary)", padding: 18 }}
            >
              <span className="soft-icon mint"><Icon name="check" size={20} /></span>
              <div>
                <strong style={{ fontSize: 15 }}>Magic Login Link Sent!</strong>
                <p style={{ marginTop: 4, fontSize: 13, lineHeight: 1.5 }}>
                  We sent a confidential, passwordless login link to <strong>{email}</strong>. Click the link in your inbox to enter your dashboard.
                </p>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => setMagicLinkSent(false)}
                  style={{ marginTop: 10, fontSize: 12 }}
                >
                  ← Resend or try a different email
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleMagicLinkSubmit}>
              <label className="field-label" htmlFor="user-email">
                University or Personal Email
              </label>
              <input
                id="user-email"
                type="email"
                className="social-btn"
                style={{ textAlign: "left", width: "100%", padding: "0 14px", marginBottom: 12 }}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@university.ac.in"
                required
                autoComplete="email"
              />
              <button
                type="submit"
                className="primary-btn full"
                disabled={isSubmitting || demoBusy || authLoading}
              >
                {isSubmitting ? "Sending Magic Link…" : "Send Passwordless Magic Link"} <Icon name="arrow" size={18} />
              </button>
            </form>
          )}

          <div
            style={{
              marginTop: 24,
              padding: 16,
              borderRadius: 12,
              background: "oklch(0.96 0.04 85)",
              border: "1px dashed oklch(0.7 0.1 70)",
              textAlign: "center",
            }}
          >
            <p style={{ fontSize: 12, color: "oklch(0.4 0.05 70)", margin: "0 0 12px", lineHeight: 1.4 }}>
              {t(
                "auth.demoSubtitle",
                isHindi
                  ? "अस्थायी डेमो सत्र में बैकएंड से प्राप्त नमूना डेटा के साथ माइंडसहाय देखें।"
                  : "Try MindSahaay with temporary sample data from the backend. No permanent account is created.",
              )}
            </p>
            <button
              type="button"
              className="primary-btn"
              onClick={() => void handleStartDemo()}
              disabled={demoBusy || isSubmitting || authLoading || isRealSignedInUser}
              aria-busy={demoBusy}
              style={{
                background: "oklch(0.53 0.115 170)",
                fontSize: 13,
                minHeight: 44,
                minWidth: 120,
                padding: "0 18px",
              }}
            >
              {demoButtonLabel}
            </button>
            {isRealSignedInUser && (
              <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                {t(
                  "auth.demoRealUserError",
                  "You are already signed in with an account. Sign out before starting a demo session.",
                )}
              </p>
            )}
          </div>

          <p className="terms">
            By continuing, you agree to our{" "}
            <button type="button" onClick={openTerms}>Terms of Care</button> and{" "}
            <button type="button" onClick={openPrivacy}>Privacy Policy</button>.
          </p>

          <div className="privacy-note">
            <Icon name="shield" size={20} />
            <span>
              <strong>Your privacy comes first.</strong> Your wellness data is encrypted and strictly isolated. It is never shared with your university administration, parents, or faculty.
            </span>
          </div>
        </div>
      </section>
    </main>
  );
}
