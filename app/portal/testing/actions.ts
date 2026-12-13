"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireTestingAccess } from "@/lib/auth";
import {
  canInteractWithTesting,
  canManageTesting,
  getItqanCompanyId,
} from "@/lib/itqan-testing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { validateQaResultSubmit } from "@/lib/qa-testing-format";
import type { QaTestResult, QaTestSeverity } from "@/types/db";
import { toArabicActionError } from "@/lib/errors/action-error";

export type ActionState = {
  error?: string;
  ok?: boolean;
  itemIds?: string[];
};

const uuidSchema = z.string().uuid("معرف غير صالح");

function parseUuid(value: string): string | null {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) return null;
  return parsed.data;
}

function revalidateTesting(projectId?: string) {
  revalidatePath("/portal/testing");
  if (projectId) revalidatePath(`/portal/testing/${projectId}`);
}

async function assertCanManage() {
  const current = await requireTestingAccess();
  if (!canManageTesting(current.profile)) {
    return { error: "ليس لديك صلاحية الإدارة" as const, current: null };
  }
  return { error: null, current };
}

async function assertCanInteract() {
  const current = await requireTestingAccess();
  if (!canInteractWithTesting(current.profile)) {
    return { error: "غير مصرح" as const, current: null };
  }
  return { error: null, current };
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------
const projectSchema = z.object({
  name: z.string().min(2, "الاسم مطلوب"),
  description: z.string().optional().nullable(),
  status: z.enum(["active", "done"]).default("active"),
});

export async function createQaProjectAction(
  _prev: ActionState | undefined,
  formData: FormData,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  const parsed = projectSchema.safeParse({
    name: formData.get("name"),
    description: formData.get("description") || null,
    status: formData.get("status") || "active",
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const company_id = await getItqanCompanyId();
  if (!company_id) return { error: "لم يتم العثور على شركة الإتقان" };

  const supabase = await createSupabaseServerClient();
  const { data: row, error } = await supabase
    .from("qa_projects")
    .insert({
      company_id,
      created_by: current.userId,
      ...parsed.data,
    })
    .select("id")
    .single<{ id: string }>();
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "create", "qa_project", row?.id, {
    name: parsed.data.name,
  });

  revalidatePath("/portal/testing");
  redirect("/portal/testing");
}

export async function updateQaProjectAction(
  projectId: string,
  _prev: ActionState | undefined,
  formData: FormData,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(projectId)) return { error: "معرف غير صالح" };

  const parsed = projectSchema.safeParse({
    name: formData.get("name"),
    description: formData.get("description") || null,
    status: formData.get("status") || "active",
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("qa_projects")
    .update(parsed.data)
    .eq("id", projectId);
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "update", "qa_project", projectId, {
    name: parsed.data.name,
    status: parsed.data.status,
  });

  revalidateTesting(projectId);
  redirect(`/portal/testing/${projectId}`);
}

export async function updateQaProjectStatusAction(
  projectId: string,
  status: "active" | "done",
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(projectId)) return { error: "معرف غير صالح" };

  const parsed = z.enum(["active", "done"]).safeParse(status);
  if (!parsed.success) return { error: "حالة غير صالحة" };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("qa_projects")
    .update({ status: parsed.data })
    .eq("id", projectId);
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "update", "qa_project", projectId, {
    status: parsed.data,
  });

  revalidateTesting(projectId);
  return { ok: true };
}

export async function deleteQaProjectAction(
  projectId: string,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(projectId)) return { error: "معرف غير صالح" };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("qa_projects")
    .delete()
    .eq("id", projectId);
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "delete", "qa_project", projectId, {});
  revalidatePath("/portal/testing");
  redirect("/portal/testing");
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------
export async function createQaSectionAction(
  projectId: string,
  _prev: ActionState | undefined,
  formData: FormData,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(projectId)) return { error: "معرف غير صالح" };

  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 1) return { error: "اسم القسم مطلوب" };

  const supabase = await createSupabaseServerClient();
  const { data: maxRow } = await supabase
    .from("qa_sections")
    .select("sort_order")
    .eq("project_id", projectId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle<{ sort_order: number }>();

  const { error } = await supabase.from("qa_sections").insert({
    project_id: projectId,
    name,
    sort_order: (maxRow?.sort_order ?? -1) + 1,
  });
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "create", "qa_section", null, {
    project_id: projectId,
    name,
  });

  revalidateTesting(projectId);
  return { ok: true };
}

export async function updateQaSectionAction(
  sectionId: string,
  projectId: string,
  _prev: ActionState | undefined,
  formData: FormData,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(sectionId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }

  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 1) return { error: "اسم القسم مطلوب" };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("qa_sections")
    .update({ name })
    .eq("id", sectionId);
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "update", "qa_section", sectionId, { name });
  revalidateTesting(projectId);
  return { ok: true };
}

export async function deleteQaSectionAction(
  sectionId: string,
  projectId: string,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(sectionId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("qa_sections")
    .delete()
    .eq("id", sectionId);
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "delete", "qa_section", sectionId, {
    project_id: projectId,
  });
  revalidateTesting(projectId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Test items
// ---------------------------------------------------------------------------
export async function createQaTestItemAction(
  sectionId: string,
  projectId: string,
  _prev: ActionState | undefined,
  formData: FormData,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(sectionId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }

  const rawTitle = (formData.get("title") as string | null) ?? "";
  const description = (formData.get("description") as string | null) || null;
  const kindParsed = z.enum(["test", "task"]).safeParse(
    formData.get("item_kind") || "test",
  );
  if (!kindParsed.success) return { error: "نوع العنصر غير صالح" };
  const item_kind = kindParsed.data;

  const titles = rawTitle
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);

  if (titles.length === 0) return { error: "العنوان مطلوب" };

  const supabase = await createSupabaseServerClient();

  const { data: section } = await supabase
    .from("qa_sections")
    .select("project_id")
    .eq("id", sectionId)
    .maybeSingle<{ project_id: string }>();

  if (!section) return { error: "القسم غير موجود" };
  if (section.project_id !== projectId) {
    return { error: "القسم لا ينتمي إلى هذه المنصة" };
  }

  const { data: maxRow } = await supabase
    .from("qa_test_items")
    .select("sort_order")
    .eq("section_id", sectionId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle<{ sort_order: number }>();

  const baseOrder = (maxRow?.sort_order ?? -1) + 1;
  const rows = titles.map((title, idx) => ({
    section_id: sectionId,
    project_id: projectId,
    title,
    description: idx === 0 ? description : null,
    item_kind,
    sort_order: baseOrder + idx,
  }));

  const { data: inserted, error } = await supabase
    .from("qa_test_items")
    .insert(rows)
    .select("id");
  if (error) return { error: toArabicActionError(error) };

  const itemIds = (inserted ?? []).map((r) => (r as { id: string }).id);

  void logAudit(current.userId, "create", "qa_test_item", itemIds[0] ?? null, {
    titles: titles.join(", "),
    item_kind,
    project_id: projectId,
  });

  revalidateTesting(projectId);
  return { ok: true, itemIds };
}

export async function updateQaTestItemAction(
  itemId: string,
  projectId: string,
  _prev: ActionState | undefined,
  formData: FormData,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(itemId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }

  const title = String(formData.get("title") ?? "").trim();
  if (!title) return { error: "العنوان مطلوب" };
  const description = (formData.get("description") as string | null) || null;
  const kindParsed = z.enum(["test", "task"]).safeParse(
    formData.get("item_kind") || "test",
  );
  if (!kindParsed.success) return { error: "نوع العنصر غير صالح" };

  const supabase = await createSupabaseServerClient();

  const { data: existing } = await supabase
    .from("qa_test_items")
    .select("item_kind, result")
    .eq("id", itemId)
    .eq("project_id", projectId)
    .maybeSingle<{ item_kind: "test" | "task"; result: QaTestResult | null }>();

  if (!existing) return { error: "عنصر الاختبار غير موجود" };

  // Kind change with a live result: archive first (same as convert).
  if (
    existing.item_kind !== kindParsed.data &&
    existing.result != null
  ) {
    const { error: resetError } = await supabase.rpc("reset_qa_test_item", {
      p_item_id: itemId,
    });
    if (resetError) return { error: toArabicActionError(resetError) };
  }

  const { error } = await supabase
    .from("qa_test_items")
    .update({
      title,
      description,
      item_kind: kindParsed.data,
    })
    .eq("id", itemId)
    .eq("project_id", projectId);
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "update", "qa_test_item", itemId, {
    title,
    item_kind: kindParsed.data,
  });
  revalidateTesting(projectId);
  return { ok: true };
}

export async function deleteQaTestItemAction(
  itemId: string,
  projectId: string,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(itemId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("qa_test_items")
    .delete()
    .eq("id", itemId)
    .eq("project_id", projectId);
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "delete", "qa_test_item", itemId, {
    project_id: projectId,
  });
  revalidateTesting(projectId);
  return { ok: true };
}

export async function submitQaTestResultAction(
  itemId: string,
  projectId: string,
  result: QaTestResult,
  resultNote: string,
  severity?: QaTestSeverity | null,
  stepsToReproduce?: string | null,
  expectedBehavior?: string | null,
): Promise<ActionState> {
  const { error: interactError, current } = await assertCanInteract();
  if (interactError || !current) return { error: interactError ?? "غير مصرح" };

  if (!parseUuid(itemId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }

  const parsedResult = z.enum(["pass", "bug", "improve"]).safeParse(result);
  if (!parsedResult.success) return { error: "نتيجة غير صالحة" };

  const severityParsed =
    severity == null
      ? { success: true as const, data: null as QaTestSeverity | null }
      : z.enum(["low", "medium", "high", "critical"]).safeParse(severity);
  if (!severityParsed.success) return { error: "درجة الخطورة غير صالحة" };

  const note = resultNote.trim();
  const steps = (stepsToReproduce ?? "").trim();
  const expected = (expectedBehavior ?? "").trim();

  const validationError = validateQaResultSubmit({
    result: parsedResult.data,
    resultNote: note,
    severity: severityParsed.data,
    stepsToReproduce: steps,
    expectedBehavior: expected,
  });
  if (validationError) return { error: validationError };

  const isManager = canManageTesting(current.profile);
  const supabase = await createSupabaseServerClient();

  const { data: existing } = await supabase
    .from("qa_test_items")
    .select("item_kind, result")
    .eq("id", itemId)
    .eq("project_id", projectId)
    .maybeSingle<{ item_kind: "test" | "task"; result: QaTestResult | null }>();

  if (!existing) return { error: "عنصر الاختبار غير موجود" };
  if (existing.item_kind !== "test") {
    return { error: "لا يمكن تسجيل نتيجة على مهمة — حوّلها إلى اختبار أولاً" };
  }

  // Managers replacing a result: archive via RPC first so reset_by is stamped.
  if (isManager && existing.result != null) {
    const { error: resetError } = await supabase.rpc("reset_qa_test_item", {
      p_item_id: itemId,
    });
    if (resetError) return { error: toArabicActionError(resetError) };
  }

  const nextSeverity =
    parsedResult.data === "bug"
      ? severityParsed.data
      : severityParsed.data ?? null;

  let query = supabase
    .from("qa_test_items")
    .update({
      result: parsedResult.data,
      result_note: note || null,
      severity: nextSeverity,
      steps_to_reproduce: steps || null,
      expected_behavior: expected || null,
      tested_by: current.userId,
      tested_at: new Date().toISOString(),
    })
    .eq("id", itemId)
    .eq("project_id", projectId)
    .eq("item_kind", "test");

  // Non-managers may only set a result when none exists yet (atomic race guard).
  if (!isManager) {
    query = query.is("result", null);
  }

  const { data, error } = await query.select("id").maybeSingle<{ id: string }>();
  if (error) return { error: toArabicActionError(error) };
  if (!data) {
    return {
      error: isManager
        ? "عنصر الاختبار غير موجود"
        : "تم تسجيل نتيجة مسبقاً — اطلب من المدير إعادة فتح العنصر",
    };
  }

  void logAudit(current.userId, "update", "qa_test_item", itemId, {
    result: parsedResult.data,
    ...(nextSeverity ? { severity: nextSeverity } : {}),
    project_id: projectId,
  });

  revalidateTesting(projectId);
  return { ok: true };
}

export type QaAttemptAttachmentRow = {
  id: string;
  scope: "item" | "result";
  mime_type: string;
  byte_size: number;
  sort_order: number;
  attempt_id: string | null;
};

export type QaAttemptRow = {
  id: string;
  result: QaTestResult;
  result_note: string | null;
  severity: QaTestSeverity | null;
  steps_to_reproduce: string | null;
  expected_behavior: string | null;
  tested_at: string | null;
  reset_at: string;
  tester: { full_name: string } | null;
  resetter: { full_name: string } | null;
  attachments?: QaAttemptAttachmentRow[];
};

/** Lazy-load attempt history for the السجل toggle (any testing-access user). */
export async function getQaTestAttemptsAction(
  itemId: string,
): Promise<{ error?: string; attempts?: QaAttemptRow[] }> {
  await requireTestingAccess();

  if (!parseUuid(itemId)) return { error: "معرف غير صالح" };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("qa_test_attempts")
    .select(
      `id, result, result_note, severity, steps_to_reproduce, expected_behavior,
       tested_at, reset_at,
       tester:tested_by(full_name),
       resetter:reset_by(full_name),
       attachments:qa_test_attachments(
         id, scope, mime_type, byte_size, sort_order, attempt_id
       )`,
    )
    .eq("item_id", itemId)
    .order("reset_at", { ascending: false });

  if (error) return { error: toArabicActionError(error) };
  const attempts = ((data ?? []) as unknown as QaAttemptRow[]).map((a) => ({
    ...a,
    attachments: [...(a.attachments ?? [])].sort(
      (x, y) => x.sort_order - y.sort_order,
    ),
  }));
  return { attempts };
}

export async function resetQaTestResultAction(
  itemId: string,
  projectId: string,
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(itemId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("reset_qa_test_item", {
    p_item_id: itemId,
  });
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "update", "qa_test_item", itemId, {
    reset: true,
    project_id: projectId,
  });

  revalidateTesting(projectId);
  return { ok: true };
}

/** Quick flip between اختبار and مهمة. */
export async function convertQaItemKindAction(
  itemId: string,
  projectId: string,
  nextKind: "test" | "task",
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(itemId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }

  const parsed = z.enum(["test", "task"]).safeParse(nextKind);
  if (!parsed.success) return { error: "نوع العنصر غير صالح" };

  const supabase = await createSupabaseServerClient();

  // Archive any live result before flipping kind so history is preserved.
  const { data: existing } = await supabase
    .from("qa_test_items")
    .select("result")
    .eq("id", itemId)
    .eq("project_id", projectId)
    .maybeSingle<{ result: QaTestResult | null }>();

  if (!existing) return { error: "عنصر الاختبار غير موجود" };

  if (existing.result != null) {
    const { error: resetError } = await supabase.rpc("reset_qa_test_item", {
      p_item_id: itemId,
    });
    if (resetError) return { error: toArabicActionError(resetError) };
  }

  const { error } = await supabase
    .from("qa_test_items")
    .update({ item_kind: parsed.data })
    .eq("id", itemId)
    .eq("project_id", projectId);
  if (error) return { error: toArabicActionError(error) };

  void logAudit(current.userId, "update", "qa_test_item", itemId, {
    item_kind: parsed.data,
    convert: true,
  });
  revalidateTesting(projectId);
  return { ok: true };
}

/** Developer: task done → convert to test for QA. */
export async function markQaTaskReadyForTestAction(
  itemId: string,
  projectId: string,
): Promise<ActionState> {
  const { error: interactError, current } = await assertCanInteract();
  if (interactError || !current) return { error: interactError ?? "غير مصرح" };

  if (!parseUuid(itemId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("mark_qa_task_ready_for_test", {
    p_item_id: itemId,
  });
  if (error) {
    if (error.message.includes("tasks only")) {
      return { error: "هذا الإجراء للمهام فقط" };
    }
    return { error: toArabicActionError(error) };
  }

  void logAudit(current.userId, "update", "qa_test_item", itemId, {
    ready_for_test: true,
    item_kind: "test",
    project_id: projectId,
  });
  revalidateTesting(projectId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Reorder
// ---------------------------------------------------------------------------
function parseUuidList(ids: string[]): string[] | null {
  if (!Array.isArray(ids) || ids.length === 0) return null;
  const out: string[] = [];
  for (const id of ids) {
    const parsed = parseUuid(id);
    if (!parsed) return null;
    out.push(parsed);
  }
  return out;
}

export async function reorderQaSectionsAction(
  projectId: string,
  orderedSectionIds: string[],
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(projectId)) return { error: "معرف غير صالح" };
  const ids = parseUuidList(orderedSectionIds);
  if (!ids) return { error: "قائمة الترتيب غير صالحة" };

  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("qa_sections")
    .select("id")
    .eq("project_id", projectId);

  if (fetchError) return { error: toArabicActionError(fetchError) };

  const existingIds = new Set((existing ?? []).map((r) => r.id as string));
  if (
    existingIds.size !== ids.length ||
    ids.some((id) => !existingIds.has(id))
  ) {
    return { error: "قائمة الأقسام غير متطابقة" };
  }

  const results = await Promise.all(
    ids.map((id, index) =>
      supabase
        .from("qa_sections")
        .update({ sort_order: index })
        .eq("id", id)
        .eq("project_id", projectId),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) return { error: toArabicActionError(failed.error) };

  void logAudit(current.userId, "update", "qa_section", null, {
    reorder: true,
    project_id: projectId,
    count: ids.length,
  });
  revalidateTesting(projectId);
  return { ok: true };
}

export async function reorderQaTestItemsAction(
  sectionId: string,
  projectId: string,
  orderedItemIds: string[],
): Promise<ActionState> {
  const { error: manageError, current } = await assertCanManage();
  if (manageError || !current) return { error: manageError ?? "غير مصرح" };

  if (!parseUuid(sectionId) || !parseUuid(projectId)) {
    return { error: "معرف غير صالح" };
  }
  const ids = parseUuidList(orderedItemIds);
  if (!ids) return { error: "قائمة الترتيب غير صالحة" };

  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("qa_test_items")
    .select("id")
    .eq("section_id", sectionId)
    .eq("project_id", projectId);

  if (fetchError) return { error: toArabicActionError(fetchError) };

  const existingIds = new Set((existing ?? []).map((r) => r.id as string));
  if (
    existingIds.size !== ids.length ||
    ids.some((id) => !existingIds.has(id))
  ) {
    return { error: "قائمة العناصر غير متطابقة" };
  }

  const results = await Promise.all(
    ids.map((id, index) =>
      supabase
        .from("qa_test_items")
        .update({ sort_order: index })
        .eq("id", id)
        .eq("section_id", sectionId)
        .eq("project_id", projectId),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) return { error: toArabicActionError(failed.error) };

  void logAudit(current.userId, "update", "qa_test_item", null, {
    reorder: true,
    section_id: sectionId,
    project_id: projectId,
    count: ids.length,
  });
  revalidateTesting(projectId);
  return { ok: true };
}
