import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { UNSAFE_NavigationContext, useInRouterContext } from "react-router";
import { useContext } from "react";
import { isAnonymousSession, useOptionalAuth } from "../providers/AuthProvider";
import { clearDemoData } from "../../features/demo-data";
import { clearAllLocalUserData } from "../../shared/lib/storage/secureStore";

export default function DemoBanner() {
  const auth = useOptionalAuth();
  const active = isAnonymousSession(auth);
  const { i18n } = useTranslation();
  const inRouter = useInRouterContext();
  const navContext = useContext(UNSAFE_NavigationContext);
  const isHindi = (i18n.language || "en").startsWith("hi");

  const [exiting, setExiting] = useState(false);
  const exitingRef = useRef(false);

  // Publish the banner height as --demo-banner-h so the fixed sidebar and sticky header sit
  // below it instead of underneath it. Removed again when the banner is not shown.
  const barRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const el = barRef.current;
    if (!active || !el) {
      root.style.removeProperty("--demo-banner-h");
      return;
    }
    const publish = () => root.style.setProperty("--demo-banner-h", `${el.offsetHeight}px`);
    publish();
    window.addEventListener("resize", publish);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(publish) : null;
    ro?.observe(el);
    return () => {
      window.removeEventListener("resize", publish);
      ro?.disconnect();
      root.style.removeProperty("--demo-banner-h");
    };
  }, [active]);

  if (!active) return null;

  const handleExitDemo = async () => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setExiting(true);
    const userId = auth?.user?.id;
    try {
      await clearDemoData();
    } catch {
      // Proceed with sign-out and local cleanup even if server RPC is unreachable.
    }
    try {
      await auth?.signOut();
    } catch {
      // Ensure local storage cleanup still runs.
    }
    await clearAllLocalUserData({ discardOutbox: true, userId });
    exitingRef.current = false;
    setExiting(false);
    if (inRouter && navContext?.navigator) {
      navContext.navigator.replace("/login");
    } else if (typeof window !== "undefined") {
      window.location.replace("/login");
    }
  };

  return (
    <aside
      ref={barRef}
      className="demo-banner-bar"
      role="region"
      aria-label={isHindi ? "डेमो खाता सूचना" : "Demo account notification"}
      data-testid="demo-account-banner"
      style={{
        background: "oklch(0.92 0.08 85)",
        color: "oklch(0.25 0.08 70)",
        borderBottom: "1px solid oklch(0.82 0.10 80)",
        padding: "8px 16px",
        fontSize: "13px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: "10px",
        zIndex: 100,
        position: "sticky",
        top: 0,
        minHeight: "48px",
        contain: "layout",
        boxSizing: "border-box",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px", minHeight: "24px" }}>
        <strong>
          {isHindi ? "डेमो खाता। केवल नमूना डेटा।" : "Demo account. Sample data only."}
        </strong>
      </div>

      <button
        type="button"
        disabled={exiting}
        aria-busy={exiting}
        onClick={() => void handleExitDemo()}
        style={{
          padding: "6px 12px",
          minHeight: "32px",
          borderRadius: "6px",
          border: "1px solid oklch(0.7 0.1 70)",
          background: "transparent",
          color: "inherit",
          cursor: exiting ? "wait" : "pointer",
          fontWeight: 700,
          fontSize: "12px",
        }}
      >
        {exiting
          ? isHindi
            ? "बाहर निकल रहे हैं…"
            : "Exiting demo…"
          : isHindi
            ? "डेमो से बाहर निकलें"
            : "Exit demo"}
      </button>
    </aside>
  );
}
