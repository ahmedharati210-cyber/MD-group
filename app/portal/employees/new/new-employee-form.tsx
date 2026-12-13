"use client";

import { CircleAlert, Loader2, User, Briefcase, FileText, Phone, StickyNote } from "lucide-react";
import { createEmployeeAction } from "../actions";
import { usePreservedFormAction } from "@/lib/hooks/use-preserved-form-action";
import type { UserRole } from "@/types/db";

type Company = { id: string; name_ar: string };

function SubmitButton({ pending }: { pending: boolean }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="inline-flex items-center gap-2 px-6 py-3 bg-primary-600 text-white rounded-xl font-semibold shadow-md hover:bg-primary-700 disabled:opacity-60"
    >
      {pending ? (
        <>
          <Loader2 className="w-4 h-4 animate-spin" />
          جارٍ الحفظ...
        </>
      ) : (
        "إضافة الموظف"
      )}
    </button>
  );
}

type Props = {
  companies: Company[];
  currentRole: UserRole;
  /** Manager: their own company. MD admin: the active shell company (may be null). */
  currentCompanyId: string | null;
};

const inputClasses =
  "w-full px-3 py-2.5 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-500 rounded-xl focus:border-primary-500 focus:ring-4 focus:ring-primary-500/10 outline-hidden disabled:bg-gray-50 dark:disabled:bg-gray-900";
const labelClasses =
  "block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1.5";
const sectionClasses =
  "bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-5 space-y-4";
const sectionTitleClasses =
  "flex items-center gap-2 text-sm font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4";

function Field({
  label,
  hint,
  span2 = false,
  children,
}: {
  label: string;
  hint?: string;
  span2?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className={span2 ? "sm:col-span-2" : ""}>
      <label className={labelClasses}>{label}</label>
      {children}
      {hint ? (
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{hint}</p>
      ) : null}
    </div>
  );
}

/**
 * Add-employee form. Submits through `usePreservedFormAction`, so the values
 * the admin typed survive a validation error. Browser autofill is disabled so
 * the admin's own saved login is not pasted into the new employee's fields.
 */
export function NewEmployeeForm({
  companies,
  currentRole,
  currentCompanyId,
}: Props) {
  const [state, onSubmit, pending] = usePreservedFormAction<{ error?: string }>(
    createEmployeeAction,
    {},
  );

  const isManager = currentRole === "company_manager";
  const visibleCompanies = isManager
    ? companies.filter((c) => c.id === currentCompanyId)
    : companies;
  const lockedCompanyName =
    companies.find((c) => c.id === currentCompanyId)?.name_ar ?? "—";

  return (
    <form onSubmit={onSubmit} autoComplete="off" className="space-y-5">
      {state?.error ? (
        <div
          role="alert"
          className="flex items-start gap-3 p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-xl"
        >
          <CircleAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <p className="text-sm text-red-700 dark:text-red-300">{state.error}</p>
        </div>
      ) : null}

      {/* ── Account Credentials ───────────────────────────────── */}
      <section className={sectionClasses}>
        <h2 className={sectionTitleClasses}>
          <User className="w-4 h-4" />
          بيانات الحساب
        </h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="الاسم الكامل" span2>
            <input
              name="full_name"
              required
              autoComplete="off"
              className={inputClasses}
            />
          </Field>
          <Field
            label="البريد الإلكتروني"
            hint="اختياري — سيُولَّد تلقائياً إذا تُرك فارغاً"
          >
            <input
              name="email"
              type="email"
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
              className={inputClasses}
            />
          </Field>
          <Field
            label="كلمة المرور المبدئية"
            hint="اختياري — سيُولَّد تلقائياً إذا تُرك فارغاً (8 أحرف على الأقل إذا أدخلتها)"
          >
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              className={inputClasses}
            />
          </Field>
        </div>
      </section>

      {/* ── Personal Information ──────────────────────────────── */}
      <section className={sectionClasses}>
        <h2 className={sectionTitleClasses}>
          <User className="w-4 h-4" />
          المعلومات الشخصية
        </h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="رقم الهاتف">
            <input name="phone" type="tel" dir="ltr" autoComplete="off" className={inputClasses} />
          </Field>
          <Field label="تاريخ الميلاد">
            <input name="date_of_birth" type="date" className={inputClasses} />
          </Field>
          <Field label="الجنس">
            <select name="gender" className={inputClasses}>
              <option value="">— اختر —</option>
              <option value="male">ذكر</option>
              <option value="female">أنثى</option>
            </select>
          </Field>
          <Field label="الجنسية">
            <input name="nationality" className={inputClasses} />
          </Field>
          <Field label="فصيلة الدم">
            <select name="blood_type" className={inputClasses}>
              <option value="">— اختر —</option>
              {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="المستوى التعليمي">
            <select name="education_level" className={inputClasses}>
              <option value="">— اختر —</option>
              <option value="high_school">ثانوي</option>
              <option value="diploma">دبلوم</option>
              <option value="bachelor">بكالوريوس</option>
              <option value="master">ماجستير</option>
              <option value="phd">دكتوراه</option>
              <option value="other">أخرى</option>
            </select>
          </Field>
          <Field label="العنوان" span2>
            <input name="address" className={inputClasses} />
          </Field>
        </div>
      </section>

      {/* ── Employment Details ────────────────────────────────── */}
      <section className={sectionClasses}>
        <h2 className={sectionTitleClasses}>
          <Briefcase className="w-4 h-4" />
          بيانات التوظيف
        </h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="المسمى الوظيفي">
            <input name="job_title" placeholder="محاسب، مهندس..." className={inputClasses} />
          </Field>
          <Field label="الفرع / القسم">
            <input name="department" className={inputClasses} />
          </Field>
          <Field label="رقم الموظف (خارجي) / البصمة">
            <input name="external_employee_number" dir="ltr" autoComplete="off" className={inputClasses} />
          </Field>
          <Field label="تاريخ التوظيف">
            <input name="hired_at" type="date" className={inputClasses} />
          </Field>
          <Field label="نوع العقد">
            <select name="contract_type" className={inputClasses}>
              <option value="">— اختر —</option>
              <option value="full_time">دوام كامل</option>
              <option value="part_time">دوام جزئي</option>
              <option value="contract">عقد مؤقت</option>
              <option value="intern">متدرب</option>
            </select>
          </Field>
          <Field label="تاريخ انتهاء العقد">
            <input name="contract_end_date" type="date" className={inputClasses} />
          </Field>

          {isManager ? (
            <div>
              <span className={labelClasses}>الشركة</span>
              <input
                type="text"
                value={lockedCompanyName}
                disabled
                readOnly
                className={inputClasses}
              />
              {/* Disabled selects are not submitted; the server ignores this value for managers anyway. */}
              <input type="hidden" name="company_id" value={currentCompanyId ?? ""} />
            </div>
          ) : (
            <div>
              <label htmlFor="company_id" className={labelClasses}>
                الشركة
              </label>
              <select
                id="company_id"
                name="company_id"
                required
                defaultValue={currentCompanyId ?? ""}
                className={inputClasses}
              >
                <option value="" disabled>
                  اختر الشركة
                </option>
                {visibleCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name_ar}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!isManager ? (
            <div>
              <label className={labelClasses}>الدور</label>
              <select name="role" defaultValue="employee" className={inputClasses}>
                <option value="employee">موظف</option>
                <option value="company_manager">مدير شركة</option>
              </select>
            </div>
          ) : (
            <input type="hidden" name="role" value="employee" />
          )}
        </div>
      </section>

      {/* ── Official Documents ────────────────────────────────── */}
      <section className={sectionClasses}>
        <h2 className={sectionTitleClasses}>
          <FileText className="w-4 h-4" />
          الوثائق الرسمية
        </h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="الرقم الوطني">
            <input name="national_id" dir="ltr" autoComplete="off" className={inputClasses} />
          </Field>
          <Field label="رقم جواز السفر">
            <input name="passport_number" dir="ltr" autoComplete="off" className={inputClasses} />
          </Field>
        </div>
      </section>

      {/* ── Emergency Contact ─────────────────────────────────── */}
      <section className={sectionClasses}>
        <h2 className={sectionTitleClasses}>
          <Phone className="w-4 h-4" />
          جهة الاتصال في الطوارئ
        </h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="الاسم">
            <input name="emergency_contact_name" autoComplete="off" className={inputClasses} />
          </Field>
          <Field label="رقم الهاتف">
            <input name="emergency_contact_phone" type="tel" dir="ltr" autoComplete="off" className={inputClasses} />
          </Field>
          <Field label="صلة القرابة">
            <input
              name="emergency_contact_relationship"
              placeholder="مثال: زوجة، أخ، والد"
              className={inputClasses}
            />
          </Field>
        </div>
      </section>

      {/* ── HR Notes (internal) ───────────────────────────────── */}
      <section className={sectionClasses}>
        <h2 className={sectionTitleClasses}>
          <StickyNote className="w-4 h-4" />
          ملاحظات HR (داخلية)
        </h2>
        <textarea
          name="hr_notes"
          rows={4}
          placeholder="ملاحظات خاصة بالـ HR — غير مرئية للموظف"
          className={`${inputClasses} resize-none`}
        />
      </section>

      <div className="pt-2">
        <SubmitButton pending={pending} />
      </div>
    </form>
  );
}
