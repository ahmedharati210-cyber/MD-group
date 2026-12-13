import type { Profile } from "@/types/db";

/**
 * Snapshot-based partial update for the employee edit form.
 *
 * The edit form ships a hidden JSON snapshot of the values it was rendered
 * with. On submit the server:
 *   1. keeps only fields whose submitted value differs from the snapshot
 *      (the "changed" set), so untouched fields are never written;
 *   2. checks each changed field against the live row, and refuses the save if
 *      someone else changed that same field after the page was loaded.
 *
 * This removes the silent full-overwrite that erased newer data when a stale
 * edit page was saved.
 */

/** Form field names that map 1:1 to `profiles` columns (text-like values). */
export const EDIT_TEXT_FIELDS = [
  "full_name",
  "phone",
  "date_of_birth",
  "gender",
  "nationality",
  "blood_type",
  "education_level",
  "address",
  "job_title",
  "department",
  "external_employee_number",
  "hired_at",
  "contract_type",
  "contract_end_date",
  "national_id",
  "passport_number",
  "emergency_contact_name",
  "emergency_contact_phone",
  "emergency_contact_relationship",
  "hr_notes",
  "company_id",
  "role",
] as const;

export type EditTextField = (typeof EDIT_TEXT_FIELDS)[number];

/** Every key the snapshot carries. `is_active` is a checkbox, stored as "1"/"0". */
export type EditKey = EditTextField | "is_active";

const SNAPSHOT_KEYS: readonly EditKey[] = [...EDIT_TEXT_FIELDS, "is_active"];

/** Arabic labels used in conflict messages. */
export const EDIT_FIELD_LABELS_AR: Record<EditKey, string> = {
  full_name: "الاسم الكامل",
  phone: "الهاتف",
  date_of_birth: "تاريخ الميلاد",
  gender: "الجنس",
  nationality: "الجنسية",
  blood_type: "فصيلة الدم",
  education_level: "المستوى التعليمي",
  address: "العنوان",
  job_title: "المسمى الوظيفي",
  department: "الفرع / القسم",
  external_employee_number: "رقم الموظف (خارجي)",
  hired_at: "تاريخ التوظيف",
  contract_type: "نوع العقد",
  contract_end_date: "تاريخ انتهاء العقد",
  national_id: "الرقم الوطني",
  passport_number: "رقم جواز السفر",
  emergency_contact_name: "اسم جهة الطوارئ",
  emergency_contact_phone: "هاتف جهة الطوارئ",
  emergency_contact_relationship: "صلة القرابة",
  hr_notes: "ملاحظات HR",
  company_id: "الشركة",
  role: "الدور",
  is_active: "حالة النشاط",
};

function toStr(value: unknown): string {
  return value == null ? "" : String(value);
}

/** Builds the snapshot the edit form embeds as a hidden input. */
export function buildEmployeeSnapshot(profile: Profile): Record<EditKey, string> {
  const row = profile as unknown as Record<string, unknown>;
  const snapshot = {} as Record<EditKey, string>;
  for (const key of EDIT_TEXT_FIELDS) {
    snapshot[key] = toStr(row[key]);
  }
  snapshot.is_active = profile.is_active ? "1" : "0";
  return snapshot;
}

/** Parses the hidden snapshot posted back by the form. Returns null when invalid. */
export function parseEmployeeSnapshot(raw: FormDataEntryValue | null): Record<EditKey, string> | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  const record = parsed as Record<string, unknown>;
  const snapshot = {} as Record<EditKey, string>;
  for (const key of SNAPSHOT_KEYS) {
    const value = record[key];
    if (typeof value !== "string") return null;
    snapshot[key] = value;
  }
  return snapshot;
}

/**
 * Reads the submitted values into comparable strings ("" for blank).
 * Only keys actually present in the form are returned, so fields the current
 * user cannot edit (disabled selects, hidden notes) are never treated as changes.
 * `is_active` is always present on the edit form (it is a checkbox).
 */
export function readSubmittedEdit(formData: FormData): Partial<Record<EditKey, string>> {
  const submitted: Partial<Record<EditKey, string>> = {};
  for (const key of EDIT_TEXT_FIELDS) {
    if (!formData.has(key)) continue;
    const value = formData.get(key);
    submitted[key] = typeof value === "string" ? value.trim() : "";
  }
  submitted.is_active = formData.get("is_active") === "on" ? "1" : "0";
  return submitted;
}

/** Keys whose submitted value differs from what the form was rendered with. */
export function changedEditKeys(
  submitted: Partial<Record<EditKey, string>>,
  snapshot: Record<EditKey, string>,
): EditKey[] {
  return (Object.keys(submitted) as EditKey[]).filter(
    (key) => (submitted[key] ?? "") !== snapshot[key],
  );
}

/** Live row value in the same comparable string form as the snapshot. */
function liveValue(key: EditKey, row: Record<string, unknown>): string {
  if (key === "is_active") return row.is_active ? "1" : "0";
  return toStr(row[key]);
}

/**
 * Changed fields whose live value no longer matches the snapshot, i.e. another
 * user changed the same field after this page was loaded. Writing them would
 * overwrite that newer value, so the caller must refuse the save.
 */
export function findEditConflicts(
  changedKeys: EditKey[],
  snapshot: Record<EditKey, string>,
  liveRow: Record<string, unknown>,
): EditKey[] {
  return changedKeys.filter((key) => liveValue(key, liveRow) !== snapshot[key]);
}
