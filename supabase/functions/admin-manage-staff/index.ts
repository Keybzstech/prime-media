
/*
 * THE PRIME MEDIA
 * SECURE STAFF ACCOUNT MANAGEMENT
 * STEP 13H — STAFF AND INVITATION MANAGEMENT
 *
 * Supported actions:
 *  1. list_statuses
 *  2. set_status: active
 *  3. set_status: paused
 *  4. set_status: banned
 *  5. list_invitations
 *  6. revoke_invitation
 *
 * Existing database functions:
 *  public.admin_get_staff_statuses
 *  public.admin_set_staff_status
 *
 * SECURITY:
 * - Validates Supabase Auth access token
 * - Verifies administrator role on the server
 * - Protects administrator accounts
 * - Prevents self-suspension
 * - Never accepts browser-supplied administrator IDs
 * - Uses service-role privileges on the server only
 * - Records status changes in the existing audit table
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL =
  Deno.env.get("SUPABASE_URL") ?? "";

const SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function allowedOrigins(): Set<string> {
  const local = [
    "https://the-prime-media.pages.dev",
    "https://the-prime-media.netlify.app",
    "http://127.0.0.1:5199",
    "http://localhost:5199",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
  ];
  const configured = (Deno.env.get("NEWSROOM_ADMIN_ORIGIN") || "")
    .split(",")
    .map((value) => value.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return new Set([...local, ...configured]);
}

const supabaseAdmin = createClient(
  SUPABASE_URL,
  SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  },
);

// RESPONSE HELPERS

function getCorsHeaders(origin: string) {
  const allowed = allowedOrigins();
  return {
    ...(origin && allowed.has(origin)
      ? { "Access-Control-Allow-Origin": origin }
      : {}),
    "Access-Control-Allow-Headers":
      "authorization, apikey, x-client-info, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-supabase-client-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "300",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  };
}

function response(
  origin: string,
  status: number,
  body: Record<string, unknown>,
) {
  return new Response(
    JSON.stringify(body),
    {
      status,
      headers: getCorsHeaders(origin),
    },
  );
}

// Supabase Auth IDs use 8-4-4-4-12 UUID format.
// Trim accidental whitespace without guessing the ID.


function normalizeUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const id = value.trim();

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  return uuidPattern.test(id) ? id : null;
}


// MAIN EDGE FUNCTION

Deno.serve(async (req: Request) => {
  const origin =
    req.headers.get("origin") ?? "";

  // Allow only configured browser origins.
  if (origin && !allowedOrigins().has(origin)) {
    return response(origin, 403, {
      ok: false,
      error: "Origin not allowed",
    });
  }

  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: getCorsHeaders(origin),
    });
  }

  if (req.method !== "POST") {
    return response(origin, 405, {
      ok: false,
      error: "Method not allowed",
    });
  }

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    console.error(
      "Missing Supabase server environment variables",
    );

    return response(origin, 500, {
      ok: false,
      error: "Server configuration unavailable",
    });
  }

  try {
    // STEP 1 — VERIFY AUTHENTICATION

    const authorization =
      req.headers.get("authorization") ?? "";

    const tokenMatch =
      authorization.match(/^Bearer\s+(.+)$/i);

    if (!tokenMatch) {
      return response(origin, 401, {
        ok: false,
        error: "Authentication required",
      });
    }

    const accessToken = tokenMatch[1];

    const {
      data: authData,
      error: authError,
    } = await supabaseAdmin.auth.getUser(
      accessToken,
    );

    if (
      authError ||
      !authData.user ||
      authData.user.is_anonymous === true ||
      authData.user.app_metadata?.provider === "anonymous"
    ) {
      return response(origin, 401, {
        ok: false,
        error: "Invalid or expired session",
      });
    }

    const administratorId =
      authData.user.id;

    // STEP 2 — VERIFY ADMINISTRATOR ROLE

    const {
      data: administrator,
      error: administratorError,
    } = await supabaseAdmin
      .from("profiles")
      .select("id, role")
      .eq("id", administratorId)
      .single();

    if (
      administratorError ||
      administrator?.role !== "admin"
    ) {
      return response(origin, 403, {
        ok: false,
        error: "Administrator access required",
      });
    }

    // The authenticated actor must also have an active database account.
    const { error: actorError } = await supabaseAdmin.rpc("prime_media_assert_staff_admin", {
      p_admin_id: administratorId,
    });
    if (actorError) return response(origin, 403, { ok: false, error: "Active administrator access required" });

    // STEP 3 — READ REQUEST

    let body: Record<string, unknown>;

    try {
      const parsed = await req.json();

      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed)
      ) {
        throw new Error("Invalid body");
      }

      body = parsed;
    } catch {
      return response(origin, 400, {
        ok: false,
        error: "Invalid JSON request",
      });
    }

    const action = body.action;

    // ACTION 1 — LIST STAFF STATUSES

    if (action === "list_statuses") {
      const { error: expiryError } = await supabaseAdmin.rpc("admin_expire_staff_invitations");
      if (expiryError) return response(origin, 500, { ok: false, error: "Could not reconcile expired invitations" });
      const { data: directory, error: directoryError } = await supabaseAdmin.rpc(
        "prime_media_admin_staff_directory", { p_admin_id: administratorId },
      );
      if (directoryError || directory?.ok !== true || !Array.isArray(directory.staff)) {
        console.error("Staff directory retrieval failed:", directoryError?.message);
        return response(origin, 500, { ok: false, error: "Could not verify staff directory; deploy the matching staff migration" });
      }
      const staff = directory.staff;
      const statuses = staff.filter((item: Record<string, unknown>) =>
        item.has_auth_user === true && item.role !== "admin" &&
        ["active", "paused", "banned"].includes(String(item.status))
      ).map((item: Record<string, unknown>) => ({
        user_id: item.user_id, status: item.status, reason: item.reason, changed_at: item.changed_at,
      }));
      return response(origin, 200, {
        ok: true, statuses, staff,
        function_version: "14-staff-identity-controls",
      });
    }

    if (action === "set_display_name") {
      const targetId = normalizeUuid(body.user_id);
      const displayName = typeof body.display_name === "string" ? body.display_name.trim() : "";
      if (!targetId || !displayName || displayName.length > 100 || /[\u0000-\u001f\u007f]/.test(displayName)) {
        return response(origin, 400, { ok: false, error: "Enter a valid staff display name (1–100 characters)" });
      }
      const { data: result, error: nameError } = await supabaseAdmin.rpc(
        "prime_media_admin_set_staff_display_name", {
          p_admin_id: administratorId, p_user_id: targetId, p_display_name: displayName,
        },
      );
      if (nameError || result?.ok !== true) {
        return response(origin, 409, { ok: false, error: "Could not save the name. A linked staff email account is required." });
      }
      return response(origin, 200, { ok: true, display_name: result.display_name });
    }

    // =========================================
    // STEP 13D — LIST STAFF INVITATIONS
    // =========================================
    // Administrator authentication and role
    // verification have already completed.

    if (action === "list_invitations") {
      const { error: expiryError } = await supabaseAdmin.rpc("admin_expire_staff_invitations");
      if (expiryError) {
        console.error("Invitation expiry reconciliation failed:", expiryError.message);
        return response(origin, 500, { ok: false, error: "Could not refresh invitation expiry status" });
      }

      const { data: invitations, error: invitationError } = await supabaseAdmin.rpc(
        "admin_list_staff_invitations",
        { p_admin_id: administratorId },
      );

      if (invitationError || !Array.isArray(invitations)) {
        console.error("Invitation listing failed:", invitationError?.message);
        return response(origin, 500, {
          ok: false,
          error: "Could not retrieve staff invitations",
        });
      }

      return response(origin, 200, {
        ok: true,
        invitations,
        count: invitations.length,
      });
    }

    // Revoke pending invitations for Writer, Editor or Subadmin.
    // Existing accounts keep their current access; new invite-only accounts
    // remain blocked by the database account-control row.
    if (action === "revoke_invitation") {
      const invitationId = normalizeUuid(body.invitation_id);
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (!invitationId) {
        return response(origin, 400, { ok: false, error: "Valid invitation ID required" });
      }
      if (!reason || reason.length > 500) {
        return response(origin, 400, { ok: false, error: "A reason of 1 to 500 characters is required" });
      }

      const { data: revoked, error: revokeError } = await supabaseAdmin.rpc(
        "admin_revoke_staff_invitation_v2",
        {
          p_invitation_id: invitationId,
          p_admin_id: administratorId,
          p_reason: reason,
        },
      );

      if (revokeError || revoked?.ok !== true) {
        console.error("Invitation revocation failed:", revokeError?.message);
        return response(origin, 409, {
          ok: false,
          error: revokeError?.message?.includes("expired")
            ? "This invitation has expired."
            : "Could not revoke the invitation. Refresh its status and try again.",
        });
      }

      // Expiry is not revocation. Never ban an account when expiry won the race.
      if (revoked.status === "expired") {
        return response(origin, 409, { ok: false, invitation_status: "expired", error: "This invitation has expired; no account was revoked. Refresh the invitation history." });
      }
      if (revoked.status !== "revoked" || typeof revoked.account_was_existing !== "boolean") {
        return response(origin, 500, { ok: false, error: "Unexpected revocation result; no Auth restriction was applied" });
      }
      const targetId = normalizeUuid(revoked.user_id);
      if (targetId && targetId === administratorId) {
        return response(origin, 403, { ok: false, error: "Administrator accounts are protected" });
      }

      // Existing accounts are not banned or paused by revoking an invitation.
      // New accounts are restricted in the SQL transaction; Auth ban is an
      // additional layer and can be reconciled if the provider call fails.
      if (targetId && revoked.account_was_existing === false) {
        const { error: banError } = await supabaseAdmin.auth.admin.updateUserById(
          targetId,
          { ban_duration: "876000h" },
        );
        if (banError) {
          console.error("Revocation Auth restriction failure:", banError.message);
          return response(origin, 500, {
            ok: false,
            partial_failure: true,
            invitation_status: "revoked",
            error: "Invitation revoked and database access blocked, but the Auth restriction needs administrator reconciliation.",
          });
        }
      }

      return response(origin, 200, {
        ok: true,
        invitation_id: invitationId,
        user_id: targetId,
        invitation_status: "revoked",
        account_was_existing: revoked.account_was_existing === true,
        message: revoked.account_was_existing === true
          ? "Invitation revoked. The existing account and its permissions were left unchanged."
          : "Invitation revoked and the unaccepted staff account restricted.",
      });
    }

    // ACTION 2 — SET STAFF STATUS

    if (action !== "set_status") {
      return response(origin, 400, {
        ok: false,
        error:
          "Unsupported staff management action",
      });
    }

    // STEP 4 — VALIDATE REQUEST

    const targetUserId = normalizeUuid(body.user_id);

    const newStatus =
      body.status;

    const reason =
      typeof body.reason === "string"
        ? body.reason.trim()
        : "";

    if (!targetUserId) {
      return response(origin, 400, {
        ok: false,
        error:
          "Invalid staff user ID: expected a UUID in 8-4-4-4-12 format",
      });
    }

    if (
      newStatus !== "active" &&
      newStatus !== "paused" &&
      newStatus !== "banned"
    ) {
      return response(origin, 400, {
        ok: false,
        error: "Invalid account status",
      });
    }

    if (reason.length > 500) {
      return response(origin, 400, {
        ok: false,
        error:
          "Reason must not exceed 500 characters",
      });
    }

    if (
      newStatus !== "active" &&
      reason.length === 0
    ) {
      return response(origin, 400, {
        ok: false,
        error:
          "A reason is required to pause or ban staff",
      });
    }

    // STEP 5 — PROTECT ADMINISTRATORS

    if (targetUserId === administratorId) {
      return response(origin, 403, {
        ok: false,
        error:
          "You cannot restrict your own account",
      });
    }

    const {
      data: targetProfile,
      error: profileError,
    } = await supabaseAdmin
      .from("profiles")
      .select("id, email, role")
      .eq("id", targetUserId)
      .single();

    if (profileError || !targetProfile) {
      return response(origin, 404, {
        ok: false,
        error: "Staff profile not found",
      });
    }

    if (
      targetProfile.role !== "writer" &&
      targetProfile.role !== "editor" &&
      targetProfile.role !== "subadmin"
    ) {
      return response(origin, 403, {
        ok: false,
        error:
          "Administrator accounts are protected",
      });
    }

    // STEP 6 — VERIFY AUTH USER

    const {
      data: targetAuth,
      error: targetAuthError,
    } =
      await supabaseAdmin.auth.admin.getUserById(
        targetUserId,
      );

    if (targetAuthError || !targetAuth.user) {
      return response(origin, 404, {
        ok: false,
        error:
          "Staff authentication account not found",
      });
    }

    // First persist the audited database decision. If it fails, Auth is not changed.
    // The RPC atomically checks first-time invitation restrictions, supports all three
    // non-admin roles and keeps the database as the authoritative restriction layer.
    const { data: result, error: statusError } = await supabaseAdmin.rpc(
      "admin_set_staff_status", {
        p_user_id: targetUserId, p_status: newStatus,
        p_reason: reason, p_performed_by: administratorId,
      },
    );
    if (statusError || result?.ok !== true) {
      console.error("Database status update failed:", statusError?.message);
      return response(origin, statusError?.code === "42501" ? 409 : 500, {
        ok: false, error: statusError?.code === "42501"
          ? "Reactivation requires a verified email and a completed first-time staff invitation."
          : "Database rejected the account restriction; Auth was not changed.",
      });
    }

    // A database pause/ban remains effective even if the provider request fails.
    // The directory shows mismatches and permits retry of the same decision.
    const banDuration = newStatus === "active" ? "none" : "876000h";
    const { error: authUpdateError } = await supabaseAdmin.auth.admin.updateUserById(
      targetUserId, { ban_duration: banDuration },
    );
    if (authUpdateError) {
      console.error("Auth restriction update failed:", authUpdateError.message);
      return response(origin, 502, {
        ok: false, partial_failure: true, status: newStatus,
        error: "The database decision was saved, but Auth is out of sync. Refresh the directory and retry the same action.",
      });
    }

    // STEP 9 — RETURN SUCCESS

    const successMessage =
      newStatus === "active"
        ? "Staff account reactivated successfully"
        : newStatus === "paused"
        ? "Staff account paused successfully"
        : "Staff account banned successfully";

    return response(origin, 200, {
      ok: true,
      message: successMessage,
      user_id: targetUserId,
      status: newStatus,
      result,
      function_version: "14-staff-identity-controls",
    });
  } catch (error) {
    console.error(
      "Staff management function error:",
      error,
    );

    return response(origin, 500, {
      ok: false,
      error:
        "Unable to process staff management request",
    });
  }
});
