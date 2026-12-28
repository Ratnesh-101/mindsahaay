import React, { lazy, Suspense, useState } from "react";
import { Routes, Route, Navigate, Link, useNavigate } from "react-router";
import ProtectedRoute from "../features/auth/ProtectedRoute";
import AppLayout from "./layouts/AppLayout";
import AuthLayout from "./layouts/AuthLayout";
import Icon from "../shared/ui/Icon";
import { isAnonymousSession, useAuth } from "./providers/AuthProvider";
import { requestCounsellorContact } from "../features/chat/api";

// Lazy-loaded routes per feature for optimal chunk loading
const Login = lazy(() => import("../features/auth/Login"));
const Onboarding = lazy(() => import("../features/onboarding/Onboarding"));
const Dashboard = lazy(() => import("../features/dashboard/Dashboard"));
const MoodCheckIn = lazy(() => import("../features/mood/MoodCheckIn"));
const Assessment = lazy(() => import("../features/assessment/Assessment"));
const CrisisPage = lazy(() => import("../features/crisis/CrisisPage"));
const ConsentLedger = lazy(() => import("../features/consent/ConsentLedger"));
const Settings = lazy(() => import("../features/settings/Settings"));
const Insights = lazy(() => import("../features/insights/Insights"));
const Goodbye = lazy(() => import("../features/settings/Goodbye"));

// Existing default exports from feature folders
const Chat = lazy(() => import("../features/chat/Chat"));
const Journal = lazy(() => import("../features/journal/Journal"));
const Doctors = lazy(() => import("../features/doctors/Doctors"));
const CampusStories = lazy(() => import("../features/stories/CampusStories"));

// Institutional Role Portals & Dashboards
const CounsellorDashboard = lazy(() => import("../features/counsellor/CounsellorDashboard"));
const AdminDashboard = lazy(() => import("../features/admin/AdminDashboard"));
const ModeratorQueue = lazy(() => import("../features/community/ModeratorQueue"));

// Modals for Chat chip actions
const BreathingModal = lazy(() => import("../features/modals/BreathingModal"));
const GroundingModal = lazy(() => import("../features/modals/GroundingModal"));

// 404 Not Found Page
const NotFound = lazy(() => import("./layouts/NotFound"));

export function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading MindSahaay feature..."
      style={{
        minHeight: "60vh",
        display: "grid",
        placeItems: "center",
        textAlign: "center",
      }}
    >
      <div>
        <span className="soft-icon mint large" style={{ margin: "0 auto 12px" }}>
          <Icon name="sparkles" size={28} />
        </span>
        <p className="muted" style={{ fontSize: 14 }}>
          Preparing your mindful space…
        </p>
      </div>
    </div>
  );
}

// 1. Chat Route with interactive chip callbacks (Breathing modal, Safety Plan, Booking)
export function ChatRoute() {
  const auth = useAuth();
  const isDemoUser = isAnonymousSession(auth);
  const navigate = useNavigate();
  const studentId = auth.user?.id || "";

  const [showBreathing, setShowBreathing] = useState(false);
  const [showGrounding, setShowGrounding] = useState(false);

  return (
    <>
      <Chat
        studentId={studentId}
        onOpenBreathing={() => setShowBreathing(true)}
        onOpenSafetyPlan={() => navigate("/crisis")}
        onBookCounsellor={() => navigate("/doctors")}
        onMessageCounsellor={async () => {
          if (isDemoUser) {
            throw new Error("Demo accounts cannot message campus counsellors.");
          }
          await requestCounsellorContact();
          navigate("/doctors?intent=message", { state: { intent: "message" } });
        }}
      />
      {showBreathing && (
        <BreathingModal
          onClose={() => setShowBreathing(false)}
          openGrounding={() => {
            setShowBreathing(false);
            setShowGrounding(true);
          }}
        />
      )}
      {showGrounding && (
        <GroundingModal onClose={() => setShowGrounding(false)} />
      )}
    </>
  );
}

// 2. Doctors Route
export function DoctorsRoute() {
  const { user } = useAuth();
  const studentId = user?.id || "";

  return <Doctors studentId={studentId} onBookSuccess={() => {}} />;
}

// 3. Journal Route
export function JournalRoute() {
  const { user } = useAuth();
  const studentId = user?.id || "";

  return <Journal studentId={studentId} />;
}

// 4. Counsellor Workspace Route
export function CounsellorRoute() {
  return <CounsellorDashboard />;
}

// 5. Institutional Admin Route
export function AdminRoute() {
  const { profile } = useAuth();

  return <AdminDashboard institutionId={profile?.institution_id || undefined} />;
}

// 6. Community Moderator Route
export function ModeratorRoute() {
  return (
    <div className="page" style={{ maxWidth: 960, margin: "0 auto" }}>
      <ModeratorQueue />
    </div>
  );
}

// 7. Crisis Route (always reachable signed out and offline)
export function CrisisAccessRoute() {
  const { user } = useAuth();
  if (user) {
    return (
      <AppLayout>
        <CrisisPage signedIn={true} />
      </AppLayout>
    );
  }
  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <main id="main-content" className="min-h-screen bg-[var(--canvas)]">
        <div
          style={{
            maxWidth: 960,
            margin: "0 auto",
            padding: "16px 24px 0",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Link to="/login" className="outline-btn" style={{ textDecoration: "none" }}>
            ← Back to Sign in
          </Link>
        </div>
        <CrisisPage signedIn={false} />
      </main>
    </>
  );
}

export default function AppRoutes() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        {/* Public Auth Routes */}
        <Route element={<AuthLayout />}>
          <Route
            path="/login"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <Login />
              </Suspense>
            }
          />
          <Route
            path="/goodbye"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <Goodbye />
              </Suspense>
            }
          />
        </Route>

        {/* Public Crisis Route (Always reachable signed out and offline) */}
        <Route
          path="/crisis"
          element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <CrisisAccessRoute />
            </Suspense>
          }
        />

        {/* Onboarding & DPDP Consent Initializer (Protected) */}
        <Route element={<AuthLayout />}>
          <Route
            path="/onboarding"
            element={
              <ProtectedRoute>
                <Suspense fallback={<RouteLoadingFallback />}>
                  <Onboarding />
                </Suspense>
              </ProtectedRoute>
            }
          />
        </Route>

        {/* Main Application Routes (Protected via useAuth & Demo Mode) */}
        <Route
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route
            path="/dashboard"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <Dashboard />
              </Suspense>
            }
          />
          <Route
            path="/mood"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <MoodCheckIn />
              </Suspense>
            }
          />
          <Route
            path="/assessment"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <Assessment />
              </Suspense>
            }
          />
          <Route
            path="/chat"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <ChatRoute />
              </Suspense>
            }
          />
          <Route
            path="/journal"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <JournalRoute />
              </Suspense>
            }
          />
          <Route
            path="/doctors"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <DoctorsRoute />
              </Suspense>
            }
          />
          <Route
            path="/stories"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <CampusStories onSelectStory={() => {}} />
              </Suspense>
            }
          />
          <Route
            path="/insights"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <Insights />
              </Suspense>
            }
          />
          <Route
            path="/consent"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <ConsentLedger />
              </Suspense>
            }
          />
          <Route
            path="/settings"
            element={
              <Suspense fallback={<RouteLoadingFallback />}>
                <Settings />
              </Suspense>
            }
          />

          {/* Role-Based Guarded Routes */}
          <Route
            path="/counsellor"
            element={
              <ProtectedRoute allowedRoles={["counsellor", "institution_admin", "super_admin"]}>
                <Suspense fallback={<RouteLoadingFallback />}>
                  <CounsellorRoute />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/moderator"
            element={
              <ProtectedRoute allowedRoles={["moderator", "institution_admin", "super_admin"]}>
                <Suspense fallback={<RouteLoadingFallback />}>
                  <ModeratorRoute />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={["institution_admin", "super_admin"]}>
                <Suspense fallback={<RouteLoadingFallback />}>
                  <AdminRoute />
                </Suspense>
              </ProtectedRoute>
            }
          />
        </Route>

        {/* 404 Catch-All Page */}
        <Route
          path="*"
          element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <NotFound />
            </Suspense>
          }
        />
      </Routes>
    </Suspense>
  );
}
