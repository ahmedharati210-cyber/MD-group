"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { profileCacheTag, requireRole } from "@/lib/auth";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import {
  DOLCE_SIGNUP_INVITE_MAX_USES,
  DOLCE_SIGNUP_INVITE_VALIDITY_DAYS,
} from "@/lib/dolce-signup-invite-config";
import { getShellCompanyIdForProfile, companyIdForProfileRole } from "@/lib/portal-active-company";
import { getCompanyData } from "@/lib/company";
import { diffFields, logAudit } from "@/lib/audit";
import {
  createEmployeeSchema,
  editEmployeeChangesSchema,
  firstIssueMessage,
  GENERIC_CREATE_ERROR_AR,
  GENERIC_UPDATE_ERROR_AR,
  mapCreateUserError,
  readTrimmedField,
} from "@/lib/employees/employee-form-schema";
import {
  changedEditKeys,
  EDIT_FIELD_LABELS_AR,
  findEditConflicts,
  parseEmployeeSnapshot,
  readSubmittedEdit,
  type EditKey,
} from "@/lib/employees/employee-update";
import type { Profile } from "@/types/db";
import { toArabicActionError } from "@/lib/errors/action-error";

export type ActionState = { error?: string };

/** Plain text create fields. Company and role are read separately (server-side rules). */
const CREATE_TEXT_KEYS = [
  "full_name",
  "phone",
  "job_title",
  "national_id",
  "hired_at",
  "date_of_birth",
  "gender",
  "nationality",
  "address",
  "department",
  "external_employee_number",
  "contract_type",
  "contract_end_date",
  "passport_number",
  "blood_type",
  "education_level",
  "emergency_contact_name",
  "emergency_contact_phone",
  "emergency_contact_relationship",
  "hr_notes",
] as const;

function readCreateTextFields(formData: FormData): Record<string, string | null> {
  return Object.fromEntries(
    CREATE_TEXT_KEYS.map((key) => [key, readTrimmedField(formData, key)]),
  );
}

export async function createEmployeeAction(
  _prev: ActionState | undefined,
  formData: FormData,
): Promise<ActionState> {
  const current = await requireRole(["md_admin", "company_manager"]);
  const isManager = current.profile.role === "company_manager";

  const requestedRole = readTrimmedField(formData, "role");
  // A manager can only add employees, never managers.
  if (isManager && requestedRole && requestedRole !== "employee") {
    return { error: "صلاحية إنشاء المدراء مخصّصة لإدارة المجموعة" };
  }

  // A manager's company is always their own, regardless of what the form sent.
  const companyId = isManager
    ? current.profile.company_id
    : readTrimmedField(formData, "company_id");
  if (isManager && !companyId) {
    return { error: "حسابك غير مرتبط بشركة." };
  }

  const rawPassword = formData.get("password");
  const parsed = createEmployeeSchema.safeParse({
    ...readCreateTextFields(formData),
    email: readTrimmedField(formData, "email")?.toLowerCase() ?? null,
    password: typeof rawPassword === "string" && rawPassword !== "" ? rawPassword : null,
    company_id: companyId,
    role: isManager ? "employee" : (requestedRole ?? "employee"),
  });
  if (!parsed.success) {
    return { error: firstIssueMessage(parsed.error) };
  }

  const domain =
    process.env.SIGNUP_INTERNAL_AUTH_EMAIL_DOMAIN ?? "signup-local.invalid";
  const finalEmail =
    parsed.data.email ?? `emp-${randomBytes(8).toString("hex")}@${domain}`;
  const finalPassword =
    parsed.data.password ?? randomBytes(16).toString("base64url");

  // Tracks the auth user so a later failure can roll it back (no orphan accounts).
  let createdUserId: string | null = null;
  let companyName: string | null = null;

  try {
    const admin = createSupabaseAdminClient();

    const { data: userData, error: userErr } = await admin.auth.admin.createUser({
      email: finalEmail,
      password: finalPassword,
      email_confirm: true,
      user_metadata: {
        full_name: parsed.data.full_name,
        role: parsed.data.role,
      },
    });
    if (userErr || !userData.user) {
      console.error("employee.create: createUser failed", userErr?.code, userErr?.message);
      return { error: mapCreateUserError(userErr) };
    }
    createdUserId = userData.user.id;

    // The trigger created a profile row; fill in the rest of the fields.
    const { error: profErr } = await admin
      .from("profiles")
      .update({
        full_name: parsed.data.full_name,
        phone: parsed.data.phone,
        role: parsed.data.role,
        company_id: parsed.data.company_id,
        job_title: parsed.data.job_title,
        national_id: parsed.data.national_id,
        hired_at: parsed.data.hired_at,
        date_of_birth: parsed.data.date_of_birth,
        gender: parsed.data.gender,
        nationality: parsed.data.nationality,
        address: parsed.data.address,
        department: parsed.data.department,
        external_employee_number: parsed.data.external_employee_number,
        contract_type: parsed.data.contract_type,
        contract_end_date: parsed.data.contract_end_date,
        passport_number: parsed.data.passport_number,
        blood_type: parsed.data.blood_type,
        education_level: parsed.data.education_level,
        emergency_contact_name: parsed.data.emergency_contact_name,
        emergency_contact_phone: parsed.data.emergency_contact_phone,
        emergency_contact_relationship: parsed.data.emergency_contact_relationship,
        hr_notes: parsed.data.hr_notes,
      })
      .eq("id", createdUserId);

    if (profErr) {
      console.error("employee.create: profile update failed", profErr.message);
      await admin.auth.admin.deleteUser(createdUserId);
      createdUserId = null;
      return { error: GENERIC_CREATE_ERROR_AR };
    }

    const { data: companyRow } = await admin
      .from("companies")
      .select("name")
      .eq("id", parsed.data.company_id)
      .maybeSingle<{ name: string }>();
    if (companyRow?.name) companyName = companyRow.name;

    await admin.from("audit_log").insert({
      actor_id: current.userId,
      action: "employee.create",
      entity: "profiles",
      entity_id: createdUserId,
      payload: {
        email: finalEmail,
        employee_name: parsed.data.full_name,
        ...(companyName ? { company_name: companyName } : {}),
      },
    });
  } catch (err) {
    console.error("employee.create: unexpected failure", err);
    if (createdUserId) {
      try {
        const admin = createSupabaseAdminClient();
        await admin.auth.admin.deleteUser(createdUserId);
      } catch (rollbackErr) {
        console.error("employee.create: rollback failed", rollbackErr);
      }
    }
    return { error: GENERIC_CREATE_ERROR_AR };
  }

  revalidatePath("/portal/employees");
  revalidateTag(profileCacheTag(createdUserId!), "default");
  revalidateTag("employees", "default");
  revalidateTag("dashboard", "default");
  // Open the new profile directly so it shows even if a list filter is restored.
  redirect(`/portal/employees/${createdUserId}?created=1`);
}

export async function updateEmployeeAction(
  _prev: ActionState | undefined,
  formData: FormData,
): Promise<ActionState> {
  const current = await requireRole(["md_admin", "company_manager"]);

  const idParsed = z.uuid().safeParse(formData.get("id"));
  if (!idParsed.success) return { error: "معرف الموظف غير صالح." };
  const id = idParsed.data;

  const snapshot = parseEmployeeSnapshot(formData.get("snapshot"));
  if (!snapshot) {
    return { error: "تعذّر التحقق من بيانات النموذج. أعد تحميل الصفحة وحاول مرة أخرى." };
  }

  const admin = createSupabaseAdminClient();
  const { data: target } = await admin
    .from("profiles")
    .select("*")
    .eq("id", id)
    .maybeSingle<Profile>();
  if (!target) return { error: "الموظف غير موجود" };

  const isGroupAdmin = current.profile.role === "md_admin";
  if (!isGroupAdmin) {
    // Mirrors the edit page guard: managers only edit employees of their own company.
    if (target.company_id !== current.profile.company_id || target.role !== "employee") {
      return { error: "صلاحيات غير كافية" };
    }
  }

  // Only fields the user actually changed are considered.
  const submitted = readSubmittedEdit(formData);
  const changedKeys = changedEditKeys(submitted, snapshot);
  if (changedKeys.length === 0) {
    redirect(`/portal/employees/${id}`);
  }

  // Refuse to overwrite a value someone else changed after this page was opened.
  const conflicts = findEditConflicts(
    changedKeys,
    snapshot,
    target as unknown as Record<string, unknown>,
  );
  if (conflicts.length > 0) {
    const labels = conflicts.map((key: EditKey) => EDIT_FIELD_LABELS_AR[key]).join("، ");
    return {
      error: `تم تعديل ${labels} من مستخدم آخر بعد فتح الصفحة. أعد تحميل الصفحة وحاول مرة أخرى.`,
    };
  }

  const candidate: Record<string, string | boolean | null> = {};
  for (const key of changedKeys) {
    const raw = submitted[key] ?? "";
    candidate[key] = key === "is_active" ? raw === "1" : raw === "" ? null : raw;
  }

  const parsed = editEmployeeChangesSchema.safeParse(candidate);
  if (!parsed.success) {
    return { error: firstIssueMessage(parsed.error) };
  }
  const data = parsed.data;

  if (current.profile.role === "company_manager") {
    if (data.role !== undefined) return { error: "لا يمكنك تغيير دور المستخدم" };
    if (data.company_id !== undefined && data.company_id !== current.profile.company_id) {
      return { error: "لا يمكنك نقل الموظف إلى شركة أخرى" };
    }
  }

  if (data.role !== undefined && data.role !== target.role) {
    if (data.role === "md_admin" && !isGroupAdmin) {
      return { error: "صلاحيات غير كافية" };
    }
    // Owners are view-only group accounts; only a super admin may change them.
    if ((data.role === "owner" || target.role === "owner") && !current.profile.is_super_admin) {
      return { error: "تغيير دور المالك مسموح للمدير العام فقط." };
    }
  }

  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) payload[key] = value;
  }

  // Company follows the role: md_admin/owner never carry a fixed company.
  if (data.role !== undefined || data.company_id !== undefined) {
    const effectiveRole = data.role ?? target.role;
    const requestedCompany = data.company_id !== undefined ? data.company_id : target.company_id;
    const resolvedCompany = companyIdForProfileRole(effectiveRole, requestedCompany);
    if (resolvedCompany !== target.company_id) {
      payload.company_id = resolvedCompany;
    } else {
      delete payload.company_id;
    }
  }

  if (Object.keys(payload).length === 0) {
    redirect(`/portal/employees/${id}`);
  }

  const { error } = await admin.from("profiles").update(payload).eq("id", id);
  if (error) {
    console.error("employee.update failed", error.message);
    return { error: GENERIC_UPDATE_ERROR_AR };
  }

  // Before/after record of exactly what changed, so lost data can be traced.
  const changes = diffFields(
    target as unknown as Record<string, unknown>,
    payload,
    Object.keys(payload),
  );
  await logAudit(current.userId, "update", "profile", id, {
    full_name: data.full_name ?? target.full_name,
    changes,
  });

  revalidatePath(`/portal/employees/${id}`);
  revalidatePath("/portal/employees");
  revalidateTag(profileCacheTag(id), "default");
  revalidateTag("employees", "default");
  revalidateTag("dashboard", "default");
  redirect(`/portal/employees/${id}`);
}

export async function deactivateEmployeeAction(formData: FormData) {
  const current = await requireRole(["md_admin", "company_manager"]);
  const id = formData.get("id");
  if (typeof id !== "string") return;

  if (id === current.userId) {
    redirect(
      `/portal/employees/${id}?error=${encodeURIComponent("لا يمكنك تعطيل حسابك الخاص.")}`,
    );
  }

  const admin = createSupabaseAdminClient();
  const { data: target } = await admin
    .from("profiles")
    .select("id, full_name, role, company_id")
    .eq("id", id)
    .maybeSingle<{
      id: string;
      full_name: string;
      role: "md_admin" | "company_manager" | "employee" | "owner";
      company_id: string | null;
    }>();
  if (!target) return;

  if (
    current.profile.role === "company_manager" &&
    (target.company_id !== current.profile.company_id || target.role !== "employee")
  ) {
    redirect(
      `/portal/employees/${id}?error=${encodeURIComponent("صلاحيات غير كافية.")}`,
    );
  }

  const { error } = await admin.from("profiles").update({ is_active: false }).eq("id", id);
  if (error) {
    console.error("employee.deactivate failed", error.message);
    redirect(
      `/portal/employees/${id}?error=${encodeURIComponent("تعذّر تعطيل الحساب. حاول مرة أخرى.")}`,
    );
  }

  await logAudit(current.userId, "update", "profile", id, {
    full_name: target.full_name,
    is_active: false,
  });
  revalidatePath("/portal/employees");
  revalidatePath(`/portal/employees/${id}`);
  revalidateTag(profileCacheTag(id), "default");
  revalidateTag("employees", "default");
  revalidateTag("dashboard", "default");
}

export type InviteTokenState = {
  error?: string;
  ok?: boolean;
  inviteUrl?: string;
};

/**
 * Creates a reusable signup invite for employees. Cap and validity are defined on the invite row.
 */
export async function generateInviteTokenAction(
  _prev: InviteTokenState | undefined,
  _formData: FormData,
): Promise<InviteTokenState> {
  const current = await requireRole(["md_admin", "company_manager"]);

  let company_id: string | null = null;

  if (current.profile.role === "company_manager") {
    if (!current.profile.company_id) {
      return { error: "لم يتم ربط حسابك بشركة." };
    }
    const company = await getCompanyData(current.profile.company_id);
    if (!company?.enabled_features?.includes("employee_signup")) {
      return {
        error:
          "طلبات التوظيف غير مفعّلة لشركتك. يفعّلها Super Admin من لوحة الإدارة.",
      };
    }
    company_id = current.profile.company_id;
  }

  if (current.profile.role === "md_admin") {
    const shellId = await getShellCompanyIdForProfile(current.profile);
    if (!shellId) {
      return { error: "اختر شركة نشطة من القائمة أولاً." };
    }
    company_id = shellId;
  }

  if (!company_id) {
    return { error: "لم يتم تحديد الشركة." };
  }

  const token = crypto.randomUUID();
  const expires = new Date(
    Date.now() + DOLCE_SIGNUP_INVITE_VALIDITY_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const admin = createSupabaseAdminClient();
  const { data: companyRow } = await admin
    .from("companies")
    .select("name")
    .eq("id", company_id)
    .maybeSingle<{ name: string }>();
  const company_name = companyRow?.name ?? null;

  const { data: insertedInvite, error } = await admin
    .from("employee_signup_invites")
    .insert({
      company_id,
      invite_token: token,
      token_expires_at: expires,
      max_uses: DOLCE_SIGNUP_INVITE_MAX_USES,
      use_count: 0,
      created_by: current.userId,
    })
    .select("id")
    .single<{ id: string }>();

  if (error) {
    return { error: toArabicActionError(error, "تعذّر إنشاء الرابط.") };
  }

  void logAudit(current.userId, "create", "employee_signup_invite", insertedInvite?.id ?? null, {
    ...(company_name ? { company_name } : {}),
    max_uses: DOLCE_SIGNUP_INVITE_MAX_USES,
    token_expires_at: new Date(expires).toLocaleString("ar-LY", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }),
  });

  const base =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "http://localhost:3000";
  const inviteUrl = `${base}/signup/${token}`;

  revalidatePath("/portal/employees");
  revalidatePath("/portal/employees/signup-requests");

  return { ok: true, inviteUrl };
}

export type DeleteSignupInviteState = {
  error?: string;
  ok?: boolean;
};

/**
 * Removes an invite campaign row; the URL stops working. Linked signup rows keep
 * `invite_id` null (on delete set null).
 */
export async function deleteSignupInviteAction(
  _prev: DeleteSignupInviteState | undefined,
  formData: FormData,
): Promise<DeleteSignupInviteState> {
  const current = await requireRole(["md_admin", "company_manager"]);

  const rawId = formData.get("invite_id");
  if (typeof rawId !== "string" || !rawId) {
    return { error: "معرف الرابط غير صالح." };
  }

  let allowedCompanyId: string | null = null;

  if (current.profile.role === "company_manager") {
    if (!current.profile.company_id) {
      return { error: "لم يتم ربط حسابك بشركة." };
    }
    const company = await getCompanyData(current.profile.company_id);
    if (!company?.enabled_features?.includes("employee_signup")) {
      return {
        error:
          "طلبات التوظيف غير مفعّلة لشركتك. يفعّلها Super Admin من لوحة الإدارة.",
      };
    }
    allowedCompanyId = current.profile.company_id;
  }

  if (current.profile.role === "md_admin") {
    const shellId = await getShellCompanyIdForProfile(current.profile);
    if (!shellId) {
      return { error: "اختر شركة نشطة من القائمة أولاً." };
    }
    allowedCompanyId = shellId;
  }

  if (!allowedCompanyId) {
    return { error: "صلاحيات غير كافية." };
  }

  const admin = createSupabaseAdminClient();
  const { data: row } = await admin
    .from("employee_signup_invites")
    .select("id, company_id")
    .eq("id", rawId)
    .maybeSingle<{ id: string; company_id: string }>();

  if (!row || row.company_id !== allowedCompanyId) {
    return { error: "الرابط غير موجود أو غير مصرّح بحذفه." };
  }

  const { data: companyRow } = await admin
    .from("companies")
    .select("name")
    .eq("id", row.company_id)
    .maybeSingle<{ name: string }>();
  const company_name = companyRow?.name ?? null;

  const { error } = await admin
    .from("employee_signup_invites")
    .delete()
    .eq("id", rawId);

  if (error) {
    return { error: toArabicActionError(error, "تعذّر حذف الرابط.") };
  }

  await admin.from("audit_log").insert({
    actor_id: current.userId,
    action: "employee_signup_invite.delete",
    entity: "employee_signup_invites",
    entity_id: rawId,
    payload: company_name ? { company_name } : {},
  });

  revalidatePath("/portal/employees");
  revalidatePath("/portal/employees/signup-requests");

  return { ok: true };
}

export async function deleteEmployeeAction(formData: FormData) {
  const current = await requireRole(["md_admin", "company_manager"]);
  const id = formData.get("id");
  if (typeof id !== "string") return;

  if (id === current.userId) {
    redirect(
      `/portal/employees/${id}?error=${encodeURIComponent(
        "لا يمكنك حذف حسابك الخاص.",
      )}`,
    );
  }

  const admin = createSupabaseAdminClient();
  const { data: target } = await admin
    .from("profiles")
    .select("id, full_name, role, company_id")
    .eq("id", id)
    .single<{
      id: string;
      full_name: string;
      role: "md_admin" | "company_manager" | "employee" | "owner";
      company_id: string | null;
    }>();
  if (!target) return;

  if (current.profile.role === "company_manager") {
    if (
      target.company_id !== current.profile.company_id ||
      target.role !== "employee"
    ) {
      redirect(
        `/portal/employees/${id}?error=${encodeURIComponent(
          "صلاحيات غير كافية.",
        )}`,
      );
    }
  }

  // Delete auth user; the profiles row cascades via FK.
  const { error } = await admin.auth.admin.deleteUser(id);
  if (error) {
    redirect(
      `/portal/employees/${id}?error=${encodeURIComponent(toArabicActionError(error))}`,
    );
  }

  await admin.from("audit_log").insert({
    actor_id: current.userId,
    action: "employee.delete",
    entity: "profiles",
    entity_id: id,
    payload: { employee_name: target.full_name, company_id: target.company_id },
  });

  revalidatePath("/portal/employees");
  revalidateTag("employees", "default");
  revalidateTag("dashboard", "default");
  redirect("/portal/employees");
}
