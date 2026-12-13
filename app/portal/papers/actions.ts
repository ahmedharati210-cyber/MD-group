"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { DocumentCategory } from "@/types/db";
import { requireUser, requireRole } from "@/lib/auth";
import { diffFields } from "@/lib/audit";
import { isPaperExpiryNeedsRenewal } from "@/lib/paper-expiry";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { toArabicActionError } from "@/lib/errors/action-error";

export type PaperDatesState = { error?: string; ok?: boolean };

const dateOrEmpty = z
  .string()
  .optional()
  .transform((s) => {
    const t = (s ?? "").trim();
    if (!t) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
    return t;
  });

const documentCategorySchema = z.enum([
  "record",
  "license",
  "chamber",
  "statistics_code",
  "contract",
  "other",
  "stats_code",
  "letter",
  "memo",
  "personal",
]);

const updatePaperSchema = z.object({
  document_id: z.string().uuid(),
  title: z.string().trim().min(1, "عنوان الورقة مطلوب"),
  category: documentCategorySchema,
  issued_on: dateOrEmpty,
  expires_on: dateOrEmpty,
  company_id: z.string().uuid().optional(),
});

export async function updatePaperDatesAction(
  _prev: PaperDatesState | undefined,
  formData: FormData,
): Promise<PaperDatesState> {
  const { userId, profile } = await requireUser();
  const companyRaw = formData.get("company_id");
  const parsed = updatePaperSchema.safeParse({
    document_id: formData.get("document_id"),
    title: formData.get("title"),
    category: formData.get("category"),
    issued_on: formData.get("issued_on") ?? undefined,
    expires_on: formData.get("expires_on") ?? undefined,
    company_id:
      typeof companyRaw === "string" && companyRaw.trim()
        ? companyRaw.trim()
        : undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }
  const { document_id, title, category, issued_on, expires_on, company_id } =
    parsed.data;

  if (issued_on && expires_on && issued_on > expires_on) {
    return {
      error: "تاريخ الإصدار يجب أن يكون قبل أو في يوم انتهاء الصلاحية",
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: doc, error: readErr } = await supabase
    .from("documents")
    .select(
      "id, company_id, owner_profile_id, expires_on, issued_on, expiry_notified_at, renewal_in_progress, title",
    )
    .eq("id", document_id)
    .maybeSingle<{
      id: string;
      company_id: string;
      owner_profile_id: string | null;
      expires_on: string | null;
      issued_on: string | null;
      expiry_notified_at: string | null;
      renewal_in_progress: boolean;
      title: string;
    }>();

  if (readErr || !doc) {
    return { error: "تعذر الوصول إلى الورقة" };
  }

  const isOwnerEmployee =
    profile.role === "employee" && doc.owner_profile_id === userId;
  const canChangeCompany =
    profile.is_super_admin || profile.role === "md_admin";
  const isManager =
    canChangeCompany ||
    (profile.role === "company_manager" &&
      doc.company_id === profile.company_id);

  if (!isOwnerEmployee && !isManager) {
    return { error: "غير مصرح لك بتعديل هذه الورقة" };
  }

  const nextCompanyId =
    canChangeCompany && company_id ? company_id : doc.company_id;

  if (canChangeCompany && company_id && company_id !== doc.company_id) {
    const { data: company, error: companyErr } = await supabase
      .from("companies")
      .select("id")
      .eq("id", company_id)
      .maybeSingle<{ id: string }>();
    if (companyErr || !company) {
      return { error: "الشركة المحددة غير موجودة" };
    }
  }

  let expiry_notified_at: string | null = doc.expiry_notified_at;
  if (expires_on !== doc.expires_on) {
    expiry_notified_at = null;
  }
  if (!expires_on) {
    expiry_notified_at = null;
  }

  // Keep renewal flag unless expiry is cleared or changed (renewal finished / reset).
  let renewal_in_progress = doc.renewal_in_progress;
  if (!expires_on || expires_on !== doc.expires_on) {
    renewal_in_progress = false;
  }

  let owner_profile_id = doc.owner_profile_id;
  if (nextCompanyId !== doc.company_id && owner_profile_id) {
    const { data: owner } = await supabase
      .from("profiles")
      .select("id, company_id")
      .eq("id", owner_profile_id)
      .maybeSingle<{ id: string; company_id: string | null }>();
    if (!owner || owner.company_id !== nextCompanyId) {
      owner_profile_id = null;
    }
  }

  const payload = {
    title,
    category: category as DocumentCategory,
    issued_on,
    expires_on,
    expiry_notified_at,
    renewal_in_progress,
    ...(nextCompanyId !== doc.company_id
      ? { company_id: nextCompanyId, owner_profile_id }
      : {}),
  };

  if (isOwnerEmployee || canChangeCompany) {
    // Employees need admin (no UPDATE RLS). Admins/super-admins use admin
    // so company reassignment is not blocked by manager-scoped policies.
    const admin = createSupabaseAdminClient();
    let query = admin.from("documents").update(payload).eq("id", document_id);
    if (isOwnerEmployee && !canChangeCompany) {
      query = query.eq("owner_profile_id", userId);
    }
    const { error } = await query;
    if (error) return { error: toArabicActionError(error) };
  } else {
    const { error } = await supabase
      .from("documents")
      .update(payload)
      .eq("id", document_id);
    if (error) return { error: toArabicActionError(error) };
  }

  const diff = diffFields(
    {
      title: doc.title,
      issued_on: doc.issued_on,
      expires_on: doc.expires_on,
    },
    { title, issued_on, expires_on },
    ["title", "issued_on", "expires_on"],
  );
  if (Object.keys(diff).length > 0) {
    const admin = createSupabaseAdminClient();
    await admin.from("audit_log").insert({
      actor_id: userId,
      action: "document.update",
      entity: "documents",
      entity_id: document_id,
      payload: diff,
    });
  }

  revalidatePath(`/portal/papers/${document_id}`);
  revalidatePath("/portal/papers");
  if (doc.owner_profile_id) {
    revalidatePath(`/portal/employees/${doc.owner_profile_id}`);
  }
  if (owner_profile_id && owner_profile_id !== doc.owner_profile_id) {
    revalidatePath(`/portal/employees/${owner_profile_id}`);
  }
  revalidateTag("papers", "default");
  revalidateTag("dashboard", "default");
  return { ok: true };
}

export type PaperRenewalState = { error?: string; ok?: boolean };

export async function setPaperRenewalInProgressAction(
  documentId: string,
  renewalInProgress: boolean,
): Promise<PaperRenewalState> {
  const { userId, profile } = await requireUser();
  const parsed = z
    .object({
      document_id: z.string().uuid(),
      renewal_in_progress: z.boolean(),
    })
    .safeParse({
      document_id: documentId,
      renewal_in_progress: renewalInProgress,
    });
  if (!parsed.success) {
    return { error: "بيانات غير صالحة" };
  }

  const supabase = await createSupabaseServerClient();
  const { data: doc, error: readErr } = await supabase
    .from("documents")
    .select("id, company_id, owner_profile_id, expires_on")
    .eq("id", parsed.data.document_id)
    .maybeSingle<{
      id: string;
      company_id: string;
      owner_profile_id: string | null;
      expires_on: string | null;
    }>();

  if (readErr || !doc) {
    return { error: "تعذر الوصول إلى الورقة" };
  }

  if (!doc.expires_on && parsed.data.renewal_in_progress) {
    return { error: "يجب تحديد تاريخ انتهاء الصلاحية أولاً" };
  }

  if (parsed.data.renewal_in_progress) {
    if (!isPaperExpiryNeedsRenewal(doc.expires_on)) {
      return {
        error: "يمكن وضع قيد التجديد فقط للأوراق المنتهية أو قرب الانتهاء",
      };
    }
  }

  const isOwnerEmployee =
    profile.role === "employee" && doc.owner_profile_id === userId;
  const isManager =
    profile.is_super_admin ||
    profile.role === "md_admin" ||
    (profile.role === "company_manager" &&
      doc.company_id === profile.company_id);

  if (!isOwnerEmployee && !isManager) {
    return { error: "غير مصرح لك بتعديل هذه الورقة" };
  }

  const payload = {
    renewal_in_progress: parsed.data.renewal_in_progress,
  };

  if (isOwnerEmployee) {
    const admin = createSupabaseAdminClient();
    const { error } = await admin
      .from("documents")
      .update(payload)
      .eq("id", parsed.data.document_id)
      .eq("owner_profile_id", userId);
    if (error) return { error: toArabicActionError(error) };
  } else {
    const { error } = await supabase
      .from("documents")
      .update(payload)
      .eq("id", parsed.data.document_id);
    if (error) return { error: toArabicActionError(error) };
  }

  {
    const admin = createSupabaseAdminClient();
    await admin.from("audit_log").insert({
      actor_id: userId,
      action: "document.update",
      entity: "documents",
      entity_id: parsed.data.document_id,
      payload: { renewal_in_progress: parsed.data.renewal_in_progress },
    });
  }

  revalidatePath(`/portal/papers/${parsed.data.document_id}`);
  revalidatePath("/portal/papers");
  if (doc.owner_profile_id) {
    revalidatePath(`/portal/employees/${doc.owner_profile_id}`);
  }
  revalidateTag("papers", "default");
  revalidateTag("dashboard", "default");
  revalidateTag("badges", "default");
  return { ok: true };
}

/** @deprecated Use updatePaperDatesAction — same implementation. */
export const updatePaperAction = updatePaperDatesAction;

export async function deletePaperAction(formData: FormData) {
  const current = await requireRole(["md_admin", "company_manager"]);
  const id = formData.get("id");
  if (typeof id !== "string") return;

  const supabase = await createSupabaseServerClient();
  // RLS will limit what this manager can read; admin still sees everything.
  const { data: doc } = await supabase
    .from("documents")
    .select("id, storage_path, company_id")
    .eq("id", id)
    .single<{ id: string; storage_path: string; company_id: string }>();

  if (!doc) {
    redirect(`/portal/papers?error=${encodeURIComponent("الملف غير موجود")}`);
  }

  if (
    current.profile.role === "company_manager" &&
    doc.company_id !== current.profile.company_id
  ) {
    redirect(
      `/portal/papers/${id}?error=${encodeURIComponent("صلاحيات غير كافية")}`,
    );
  }

  const admin = createSupabaseAdminClient();

  if (doc.storage_path) {
    await admin.storage.from("documents").remove([doc.storage_path]);
  }

  const { error } = await admin.from("documents").delete().eq("id", id);
  if (error) {
    redirect(
      `/portal/papers/${id}?error=${encodeURIComponent(toArabicActionError(error))}`,
    );
  }

  await admin.from("audit_log").insert({
    actor_id: current.userId,
    action: "document.delete",
    entity: "documents",
    entity_id: id,
  });

  revalidatePath("/portal/papers");
  revalidateTag("papers", "default");
  revalidateTag("dashboard", "default");
  redirect("/portal/papers");
}
