import { supabase } from "../../shared/lib/supabase";
import { getAuthenticatedSession } from "../../shared/lib/api/sessionHelper";
import { ApiError } from "../../shared/lib/api/errors";

export interface UserNotification {
  id: string;
  title: string;
  body: string;
  type: string;
  createdAt: string;
  read: boolean;
}

const SUPPORTED_NOTIFICATION_TYPES = new Set([
  "handoff_offer",
  "risk_overdue",
  "checkback_want_to_talk",
]);

function isSupportedNotificationType(type: unknown): boolean {
  if (typeof type !== "string") return false;
  return type.startsWith("appointment") || SUPPORTED_NOTIFICATION_TYPES.has(type);
}

/**
 * Fetches notifications addressed to the signed-in user: appointment reminders as well as
 * crisis follow-up notifications (`handoff_offer`, `risk_overdue`, `checkback_want_to_talk`).
 * Always filters by `user_id = user.id` so callers only see notifications addressed to them.
 */
export async function fetchUserNotifications(): Promise<UserNotification[]> {
  const { user } = await getAuthenticatedSession();
  const { data, error } = await supabase
    .from("notifications")
    .select("id, title, body, type, read, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) {
    throw new ApiError(error.message, 500, error.code ?? "DB_ERROR");
  }
  return (data ?? [])
    .filter((r: Record<string, unknown>) => isSupportedNotificationType(r.type))
    .map((r: Record<string, unknown>) => ({
      id: String(r.id),
      title: String(r.title),
      body: String(r.body),
      type: String(r.type),
      createdAt: String(r.created_at),
      read: Boolean(r.read),
    }));
}
