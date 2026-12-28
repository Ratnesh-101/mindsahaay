import React, { useState, useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import DemoBanner from "./DemoBanner";
import Header, { type HeaderUser } from "../../features/navigation/Header";
import Sidebar from "../../features/navigation/Sidebar";
import MobileNav from "../../features/navigation/MobileNav";
import SosModal from "../../features/modals/SosModal";
import SafetyCardModal from "../../features/modals/SafetyCardModal";
import PrivacyModal from "../../features/modals/PrivacyModal";
import NotificationModal from "../../features/modals/NotificationModal";
import TermsModal from "../../features/modals/TermsModal";
import { useAuth, isAnonymousSession } from "../providers/AuthProvider";
import { audioEngine } from "../../audio/EnhancedAudioEngine";
import { SyncChip, OfflineBanner, UpdateToast, useLogoutGuard } from "../../features/offline-ui";
import { initOutbox } from "../../shared/lib/offline";
import { supabase } from "../../shared/lib/supabase";
import { warmCrisisConsentCache } from "../../features/chat/api";
import { fetchUserNotifications } from "../../features/modals/notifications";
import { clearDemoData } from "../../features/demo-data";
import { clearAllLocalUserData } from "../../shared/lib/storage/secureStore";

interface AppLayoutProps {
  children?: React.ReactNode;
}

export default function AppLayout({ children }: AppLayoutProps = {}) {
  const location = useLocation();
  const navigate = useNavigate();
  const auth = useAuth();
  const { user, profile, signOut } = auth;
  const isDemoUser = isAnonymousSession(auth);

  // Active navigation key based on current pathname
  const [active, setActive] = useState<string>("dashboard");

  useEffect(() => {
    const path = location.pathname.replace(/^\//, "") || "dashboard";
    setActive(path);
  }, [location.pathname]);

  // Dark Mode state
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("mindsahaay-theme") === "dark";
    }
    return false;
  });

  useEffect(() => {
    if (darkMode) {
      document.documentElement.setAttribute("data-theme", "dark");
      localStorage.setItem("mindsahaay-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
      localStorage.setItem("mindsahaay-theme", "light");
    }
  }, [darkMode]);

  // Ambient soundscape state
  const [ambientSound, setAmbientSound] = useState<"off" | "rain" | "bowl">("off");

  const toggleAmbientSound = () => {
    if (ambientSound === "off") {
      audioEngine.startRain();
      setAmbientSound("rain");
    } else if (ambientSound === "rain") {
      audioEngine.startSingingBowl();
      setAmbientSound("bowl");
    } else {
      audioEngine.stop();
      setAmbientSound("off");
    }
  };

  // Modals state
  const [activeModal, setActiveModal] = useState<
    "sos" | "safetyCard" | "notification" | "privacy" | "terms" | null
  >(null);

  const performLogout = async () => {
    audioEngine.stop();
    if (isDemoUser) {
      try {
        await clearDemoData();
      } catch {
        // Best-effort demo data clear before signing out.
      }
      await signOut();
      await clearAllLocalUserData({ discardOutbox: true, userId: user?.id });
    } else {
      await signOut();
    }
    navigate("/login", { replace: true });
  };

  // Unsynced offline entries are never dropped silently: the guard asks first.
  // Session expiry does not pass through here (documented limitation); items stay encrypted
  // on the device and the outbox purges them after 7 days.
  const outboxUserId = user?.id || profile?.id || "";

  // Start the offline outbox for the signed-in user: purge items older than 7 days, flush now
  // if online, and flush again whenever the connection returns. The cleanup removes the listener on
  // logout or user change.
  useEffect(() => {
    if (!user?.id || isDemoUser) return undefined;
    // Also fill the crisis-consent cache while online, so a crisis that happens offline is queued
    // immediately instead of after a network lookup (see logChatCrisisEvent).
    void warmCrisisConsentCache();
    const warm = () => void warmCrisisConsentCache();
    window.addEventListener("online", warm);
    const stopOutbox = initOutbox(user.id);
    return () => {
      window.removeEventListener("online", warm);
      stopOutbox();
    };
  }, [user?.id, isDemoUser]);
  const { requestLogout: handleLogout, dialog: logoutGuardDialog } = useLogoutGuard(
    outboxUserId,
    performLogout,
  );

  const handleNavigate = (navId: string) => {
    setActive(navId);
    const target = `/${navId}`;
    if (location.pathname !== target) {
      navigate(target);
    }
  };

  const [hasUnread, setHasUnread] = useState(false);
  useEffect(() => {
    if (!user?.id) {
      setHasUnread(false);
      return;
    }
    let mounted = true;
    fetchUserNotifications()
      .then((items) => {
        if (mounted) setHasUnread(items.some((r) => !r.read));
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [user?.id]);

  const [institutionName, setInstitutionName] = useState<string | null>(null);
  useEffect(() => {
    const instId = profile?.institution_id;
    if (!instId) {
      setInstitutionName(null);
      return;
    }
    let active = true;
    async function loadInstitution() {
      try {
        const { data, error } = await supabase
          .from("institutions")
          .select("name")
          .eq("id", instId)
          .maybeSingle();
        if (!active) return;
        if (!error && data && typeof (data as { name?: unknown }).name === "string") {
          setInstitutionName((data as { name: string }).name);
        } else {
          setInstitutionName(null);
        }
      } catch {
        if (active) setInstitutionName(null);
      }
    }
    void loadInstitution();
    return () => {
      active = false;
    };
  }, [profile?.institution_id]);

  // Format user profile for Header
  const userInitials = (profile?.alias || user?.email?.split("@")[0] || "ST")
    .slice(0, 2)
    .toUpperCase();

  const headerUser: HeaderUser = {
    name: isDemoUser
      ? "Demo User"
      : profile?.alias || user?.email?.split("@")[0] || "Campus Student",
    email: user?.email || "",
    institution: isDemoUser ? "Sample account" : institutionName || "Campus Student",
    initials: isDemoUser ? "DU" : userInitials,
  };

  return (
    <>
      {/* WCAG 2.2 AA Skip Link */}
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Demo Account Banner */}
      <DemoBanner />

      <div className="app-shell" lang="en">
        <Sidebar
          active={active}
          setActive={handleNavigate}
          logout={handleLogout}
          openPrivacy={() => setActiveModal("privacy")}
          userRole={profile?.role || "student"}
        />

        <main className="content" id="main-content" tabIndex={-1}>
          <Header
            active={active}
            currentUser={headerUser}
            darkMode={darkMode}
            toggleDarkMode={() => setDarkMode(!darkMode)}
            ambientSound={ambientSound}
            toggleAmbientSound={toggleAmbientSound}
            openSos={() => setActiveModal("sos")}
            openNotification={() => setActiveModal("notification")}
            openSettings={() => navigate("/settings")}
            openSafetyCard={() => setActiveModal("safetyCard")}
            hasUnread={hasUnread}
          />

          <div className="offline-ui-strip">
            {outboxUserId && <SyncChip userId={outboxUserId} />}
            <OfflineBanner />
            <UpdateToast />
          </div>

          {children ?? <Outlet />}
        </main>

        {/* Mobile Navigation */}
        <MobileNav
          active={active}
          setActive={handleNavigate}
          userRole={profile?.role || "student"}
        />

        {/* Global Modals in Our Scope */}
        {activeModal === "sos" && (
          <SosModal
            onClose={() => setActiveModal(null)}
            openSafetyCard={() => setActiveModal("safetyCard")}
          />
        )}
        {activeModal === "safetyCard" && (
          <SafetyCardModal
            student={{ name: headerUser.name, institution: headerUser.institution }}
            onClose={() => setActiveModal(null)}
          />
        )}
        {activeModal === "notification" && (
          <NotificationModal onClose={() => setActiveModal(null)} />
        )}
        {activeModal === "privacy" && (
          <PrivacyModal
            studentId={profile?.id || user?.id || ""}
            onClose={() => setActiveModal(null)}
          />
        )}
        {logoutGuardDialog}
        {activeModal === "terms" && (
          <TermsModal onClose={() => setActiveModal(null)} />
        )}
      </div>
    </>
  );
}
