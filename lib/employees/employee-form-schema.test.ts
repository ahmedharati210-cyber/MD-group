import { describe, expect, it } from "vitest";
import {
  createEmployeeSchema,
  firstIssueMessage,
  GENERIC_CREATE_ERROR_AR,
  mapCreateUserError,
  readTrimmedField,
} from "@/lib/employees/employee-form-schema";

const VALID_COMPANY = "11111111-1111-4111-8111-111111111111";

function validCreateInput(overrides: Record<string, unknown> = {}) {
  return {
    full_name: "أحمد علي",
    email: null,
    password: null,
    company_id: VALID_COMPANY,
    role: "employee" as const,
    phone: null,
    job_title: null,
    national_id: null,
    hired_at: null,
    date_of_birth: null,
    gender: null,
    nationality: null,
    address: null,
    department: null,
    external_employee_number: null,
    contract_type: null,
    contract_end_date: null,
    passport_number: null,
    blood_type: null,
    education_level: null,
    emergency_contact_name: null,
    emergency_contact_phone: null,
    emergency_contact_relationship: null,
    hr_notes: null,
    ...overrides,
  };
}

describe("readTrimmedField", () => {
  it("trims values and maps blank or missing to null", () => {
    const fd = new FormData();
    fd.set("phone", "  0911690100 ");
    fd.set("job_title", "   ");
    expect(readTrimmedField(fd, "phone")).toBe("0911690100");
    expect(readTrimmedField(fd, "job_title")).toBeNull();
    expect(readTrimmedField(fd, "missing")).toBeNull();
  });
});

describe("createEmployeeSchema", () => {
  it("accepts a minimal valid employee", () => {
    expect(createEmployeeSchema.safeParse(validCreateInput()).success).toBe(true);
  });

  it("rejects a password shorter than 8 characters with an Arabic message", () => {
    const result = createEmployeeSchema.safeParse(validCreateInput({ password: "abc" }));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(firstIssueMessage(result.error)).toBe("كلمة المرور يجب أن تكون 8 أحرف على الأقل");
    }
  });

  it("rejects an invalid email with an Arabic message", () => {
    const result = createEmployeeSchema.safeParse(validCreateInput({ email: "not-an-email" }));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(firstIssueMessage(result.error)).toBe("البريد الإلكتروني غير صالح");
    }
  });

  it("rejects a missing company with an Arabic message", () => {
    const result = createEmployeeSchema.safeParse(validCreateInput({ company_id: null }));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(firstIssueMessage(result.error)).toBe("اختر الشركة");
    }
  });

  it("rejects a full name shorter than 2 characters", () => {
    const result = createEmployeeSchema.safeParse(validCreateInput({ full_name: "أ" }));
    expect(result.success).toBe(false);
  });

  it("does not allow creating an owner or md_admin through the employee form", () => {
    expect(createEmployeeSchema.safeParse(validCreateInput({ role: "owner" })).success).toBe(false);
    expect(createEmployeeSchema.safeParse(validCreateInput({ role: "md_admin" })).success).toBe(false);
  });
});

describe("mapCreateUserError", () => {
  it("maps duplicate email to an Arabic message", () => {
    expect(
      mapCreateUserError({
        message: "A user with this email address has already been registered",
        code: "email_exists",
      }),
    ).toContain("مسجّل مسبقاً");
  });

  it("maps a trigger/profile failure to the database message", () => {
    expect(mapCreateUserError({ message: "Database error creating new user" })).toBe(
      "تعذّر حفظ بيانات الموظف في قاعدة البيانات. حاول مرة أخرى.",
    );
  });

  it("maps weak passwords to the 8-character rule", () => {
    expect(mapCreateUserError({ message: "Password should be at least 6 characters." })).toBe(
      "كلمة المرور ضعيفة. يجب أن تكون 8 أحرف على الأقل.",
    );
  });

  it("never returns the raw English message for unknown errors", () => {
    expect(mapCreateUserError({ message: "socket hang up" })).toBe(GENERIC_CREATE_ERROR_AR);
    expect(mapCreateUserError(undefined)).toBe(GENERIC_CREATE_ERROR_AR);
  });
});
