import { z } from "zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase, getFunctionUrl } from "../supabase";
import { getAuthenticatedSession } from "./sessionHelper";
import { ApiError, ValidationError } from "./errors";

export const ExportMetadataSchema = z
  .object({
    platform: z.string(),
    exportedAt: z.string(),
    regulations: z.string(),
    studentId: z.string(),
  })
  .strict();
export type ExportMetadata = z.infer<typeof ExportMetadataSchema>;

export const DataPortabilityExportSchema = z
  .object({
    metadata: ExportMetadataSchema,
    profile: z.record(z.string(), z.unknown()).nullable(),
    consents: z.array(z.record(z.string(), z.unknown())).default([]),
    moods: z.array(z.record(z.string(), z.unknown())).default([]),
    assessments: z.array(z.record(z.string(), z.unknown())).default([]),
    journals: z.array(z.record(z.string(), z.unknown())).default([]),
    thoughtRecords: z.array(z.record(z.string(), z.unknown())).optional(),
    safetyPlan: z.record(z.string(), z.unknown()).nullable().optional(),
    appointments: z.array(z.record(z.string(), z.unknown())).default([]),
    careShares: z.array(z.record(z.string(), z.unknown())).optional(),
    auditLogs: z.array(z.record(z.string(), z.unknown())).optional(),
    encryptedBlobs: z.array(z.record(z.string(), z.unknown())).optional(),
    chatSessions: z.array(z.record(z.string(), z.unknown())).optional(),
    chatMessages: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .strict();
export type DataPortabilityExport = z.infer<typeof DataPortabilityExportSchema>;

export const DeleteAccountResultSchema = z.object({
  success: z.boolean(),
  erasedAt: z.string(),
});
export type DeleteAccountResult = z.infer<typeof DeleteAccountResultSchema>;

/**
 * Downloads / retrieves a complete, machine-readable JSON archive of all student health records.
 * Compliant with India DPDP Act 2023 Right to Information & Data Portability.
 */
export async function exportStudentData(): Promise<DataPortabilityExport> {
  const { session, user } = await getAuthenticatedSession();

  const edgeUrl = getFunctionUrl("/me/export");
  let res: Response | null = null;
  try {
    res = await fetch(edgeUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
      },
    });
  } catch {
    // Network unreachable: fallback below aggregates directly across RLS-protected Supabase tables
  }

  if (res) {
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const errObj = json as { error?: string; code?: string } | null;
      throw new ApiError(
        errObj?.error || `Data export failed with status ${res.status}`,
        res.status,
        errObj?.code,
        { original: errObj },
      );
    }

    const parsedEdge = DataPortabilityExportSchema.safeParse(json);
    if (!parsedEdge.success) {
      throw new ValidationError("Data export response did not match the expected portability schema", {
        issues: parsedEdge.error.issues,
      });
    }
    return parsedEdge.data;
  }

  // Fallback when edge endpoint is unreachable: aggregate all student tables directly (ciphertext only for encrypted tables)
  const [
    profileRes,
    consentsRes,
    moodsRes,
    assessmentsRes,
    journalsRes,
    thoughtRecordsRes,
    safetyPlanRes,
    appointmentsRes,
    careSharesRes,
    auditLogsRes,
    encryptedBlobsRes,
    chatSessionsRes,
    chatMessagesRes,
  ] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase.from("consents").select("*").eq("student_id", user.id),
    supabase.from("mood_entries").select("*").eq("student_id", user.id),
    supabase.from("assessments").select("*").eq("student_id", user.id),
    supabase.from("journal_entries").select("id, student_id, ciphertext, iv, salt, created_at, updated_at").eq("student_id", user.id),
    supabase.from("thought_records").select("id, student_id, ciphertext, iv, salt, created_at, updated_at").eq("student_id", user.id),
    supabase.from("safety_plans").select("*").eq("student_id", user.id).maybeSingle(),
    supabase.from("appointments").select("*").eq("student_id", user.id),
    supabase.from("care_shares").select("*").eq("student_id", user.id),
    supabase.from("audit_log").select("id, actor_id, action, resource_type, resource_id, created_at").eq("actor_id", user.id),
    supabase.from("encrypted_blobs").select("slot, user_id, ciphertext, iv, salt, version, updated_at").eq("user_id", user.id),
    supabase.from("chat_sessions").select("id, user_id, created_at, updated_at").eq("user_id", user.id),
    supabase.from("chat_messages").select("id, session_id, user_id, role, ciphertext, iv, salt, created_at").eq("user_id", user.id),
  ]);

  // A failed read must never become an empty section in a "complete" export (the student would think
  // that data does not exist), so any query error fails the whole export.
  const failed = [
    profileRes,
    consentsRes,
    moodsRes,
    assessmentsRes,
    journalsRes,
    thoughtRecordsRes,
    safetyPlanRes,
    appointmentsRes,
    careSharesRes,
    auditLogsRes,
    encryptedBlobsRes,
    chatSessionsRes,
    chatMessagesRes,
  ].find((r) => r.error);
  if (failed?.error) {
    throw new ApiError(`Data export failed: ${failed.error.message}`, 500, failed.error.code, { original: failed.error });
  }

  const exportPayload: DataPortabilityExport = {
    metadata: {
      platform: "MindSahaay",
      exportedAt: new Date().toISOString(),
      regulations: "India DPDP Act 2023 & Mental Healthcare Act 2017",
      studentId: user.id,
    },
    profile: profileRes.data ?? null,
    consents: consentsRes.data ?? [],
    moods: moodsRes.data ?? [],
    assessments: assessmentsRes.data ?? [],
    journals: journalsRes.data ?? [],
    thoughtRecords: thoughtRecordsRes.data ?? [],
    safetyPlan: safetyPlanRes.data ?? null,
    appointments: appointmentsRes.data ?? [],
    careShares: careSharesRes.data ?? [],
    auditLogs: auditLogsRes.data ?? [],
    encryptedBlobs: encryptedBlobsRes.data ?? [],
    chatSessions: chatSessionsRes.data ?? [],
    chatMessages: chatMessagesRes.data ?? [],
  };

  const parsed = DataPortabilityExportSchema.safeParse(exportPayload);
  if (!parsed.success) {
    throw new ValidationError("Failed to construct valid data portability export", {
      issues: parsed.error.issues,
    });
  }

  return parsed.data;
}

/**
 * Permanently erases all student profile records, encrypted journals, moods, assessments,
 * and auth identity under the DPDP Act 2023 Right to Erasure / Right to be Forgotten.
 *
 * Deletion MUST succeed on the edge backend (which deletes auth.users with the service role).
 * Failures are never swallowed, so local state is never wiped if server erasure fails.
 */
export async function deleteStudentAccount(): Promise<DeleteAccountResult> {
  const { session } = await getAuthenticatedSession();

  const edgeUrl = getFunctionUrl("/me");
  let res: Response;
  try {
    res = await fetch(edgeUrl, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
      },
    });
  } catch (networkError) {
    throw new ApiError(
      "Unable to reach the account deletion service. Your account and local data were not deleted — please retry.",
      503,
      "ACCOUNT_DELETE_UNREACHABLE",
      { original: networkError },
    );
  }

  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const errObj = json as { error?: string; code?: string } | null;
    throw new ApiError(
      errObj?.error || `Account deletion failed with status ${res.status}. Please retry.`,
      res.status,
      errObj?.code || "ACCOUNT_DELETE_FAILED",
      { original: errObj },
    );
  }

  const parsed = z
    .object({
      success: z.literal(true),
      erasedAt: z.string().optional(),
    })
    .safeParse(json);

  if (!parsed.success) {
    throw new ApiError(
      "Account deletion endpoint returned an unexpected response.",
      res.status || 500,
      "INVALID_DELETE_RESPONSE",
      { original: json },
    );
  }

  // Clear local Supabase Auth session after server erasure succeeded
  try {
    await supabase.auth.signOut();
  } catch {
    // Session token may already be invalidated on the server after auth.users erasure
  }

  return {
    success: true,
    erasedAt: parsed.data.erasedAt ?? new Date().toISOString(),
  };
}

/**
 * Saves the display name / alias on the student's own profile row. Resolves only after the backend
 * confirmed that exactly the signed-in student's row was updated.
 */
export async function updateStudentAlias(alias: string): Promise<string> {
  const clean = alias.trim().slice(0, 40);
  if (!clean) {
    throw new ValidationError("Alias cannot be empty");
  }
  const { user } = await getAuthenticatedSession();
  const { data, error } = await supabase.from("profiles").update({ alias: clean }).eq("id", user.id).select("id");
  if (error) {
    throw new ApiError(error.message, 500, error.code, { original: error });
  }
  if (!data || data.length === 0) {
    throw new ApiError("Profile not found, so the display name was not saved.", 404, "PROFILE_NOT_FOUND");
  }
  return clean;
}

export function useExportData() {
  return useMutation({
    mutationFn: () => exportStudentData(),
  });
}

export function useDeleteAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteStudentAccount(),
    onSuccess: () => {
      queryClient.clear();
    },
  });
}
