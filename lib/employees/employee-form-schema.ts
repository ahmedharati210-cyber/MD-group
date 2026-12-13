import { z } from "zod";

/**
 * Pure validation + normalisation for the employee create/edit forms.
 *
 * Lives outside `app/portal/employees/actions.ts` because a "use server" file
 * may only export async functions. Keeping it here also makes it unit-testable.
 */

export const GENERIC_CREATE_ERROR_AR = "تعذّر إنشاء حساب الموظف. حاول مرة أخرى.";
export const GENERIC_UPDATE_ERROR_AR = "تعذّر حفظ التعديلات. حاول مرة أخرى.";

/** Read a text form field: trimmed string, or null when blank/missing. */
export function readTrimmedField(formData: FormData, key: string): string | null {
  const value = formData.get(key);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

const optionalText = z.string().max(500, "النص طويل جداً (500 حرف كحد أقصى)").nullable().optional();
const optionalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "صيغة التاريخ غير صحيحة")
  .nullable()
  .optional();

const GENDER = ["male", "female"] as const;
const BLOOD_TYPE = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
const EDUCATION = ["high_school", "diploma", "bachelor", "master", "phd", "other"] as const;
const CONTRACT = ["full_time", "part_time", "contract", "intern"] as const;

/** Shared HR/profile fields, identical for create and edit. */
const profileFieldsShape = {
  full_name: z
    .string({ error: "الاسم الكامل مطلوب" })
    .trim()
    .min(2, "الاسم الكامل مطلوب (حرفان على الأقل)"),
  phone: optionalText,
  job_title: optionalText,
  national_id: optionalText,
  hired_at: optionalDate,
  date_of_birth: optionalDate,
  gender: z.enum(GENDER, { error: "قيمة الجنس غير صالحة" }).nullable().optional(),
  nationality: optionalText,
  address: optionalText,
  department: optionalText,
  external_employee_number: optionalText,
  contract_type: z.enum(CONTRACT, { error: "نوع العقد غير صالح" }).nullable().optional(),
  contract_end_date: optionalDate,
  passport_number: optionalText,
  blood_type: z.enum(BLOOD_TYPE, { error: "فصيلة الدم غير صالحة" }).nullable().optional(),
  education_level: z.enum(EDUCATION, { error: "المستوى التعليمي غير صالح" }).nullable().optional(),
  emergency_contact_name: optionalText,
  emergency_contact_phone: optionalText,
  emergency_contact_relationship: optionalText,
  hr_notes: optionalText,
};

export const createEmployeeSchema = z.object({
  ...profileFieldsShape,
  email: z
    .email({ error: "البريد الإلكتروني غير صالح" })
    .nullable()
    .optional(),
  password: z
    .string()
    .min(8, "كلمة المرور يجب أن تكون 8 أحرف على الأقل")
    .nullable()
    .optional(),
  company_id: z.uuid({ error: "اختر الشركة" }),
  role: z.enum(["employee", "company_manager"], { error: "الدور غير صالح" }),
});

/** Partial schema: only the fields the user actually changed are validated. */
export const editEmployeeChangesSchema = z
  .object({
    ...profileFieldsShape,
    company_id: z.uuid({ error: "الشركة غير صالحة" }).nullable(),
    role: z.enum(["employee", "company_manager", "md_admin", "owner"], {
      error: "الدور غير صالح",
    }),
    is_active: z.boolean(),
  })
  .partial();

/** First human-readable message from a failed zod parse. */
export function firstIssueMessage(error: z.ZodError, fallback = "بيانات غير صالحة"): string {
  return error.issues[0]?.message ?? fallback;
}

type AuthErrorLike = { message?: string; code?: string } | null | undefined;

/**
 * Translate Supabase Auth / trigger errors into Arabic messages the admin can act on.
 * Never returns the raw English message to the UI.
 */
export function mapCreateUserError(error: AuthErrorLike): string {
  const message = error?.message ?? "";
  const code = error?.code ?? "";

  if (
    code === "email_exists" ||
    code === "user_already_exists" ||
    /already (been )?registered/i.test(message)
  ) {
    return "هذا البريد الإلكتروني مسجّل مسبقاً. استخدم بريداً آخر أو اتركه فارغاً ليتم توليده.";
  }
  if (code === "weak_password" || /password.*(least|short|weak)/i.test(message)) {
    return "كلمة المرور ضعيفة. يجب أن تكون 8 أحرف على الأقل.";
  }
  if (code === "email_address_invalid" || /email.*invalid|invalid.*email/i.test(message)) {
    return "البريد الإلكتروني غير صالح.";
  }
  if (/database error/i.test(message)) {
    return "تعذّر حفظ بيانات الموظف في قاعدة البيانات. حاول مرة أخرى.";
  }
  return GENERIC_CREATE_ERROR_AR;
}
