import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GENERIC_ACTION_ERROR_AR, toArabicActionError } from "./action-error";

describe("toArabicActionError", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps unique violations by code", () => {
    expect(toArabicActionError({ code: "23505", message: "x" })).toBe(
      "هذا السجل موجود مسبقاً.",
    );
  });

  it("maps duplicate key messages without a code", () => {
    expect(
      toArabicActionError(new Error('duplicate key value violates unique constraint "x"')),
    ).toBe("هذا السجل موجود مسبقاً.");
  });

  it("maps foreign key, check and not-null violations", () => {
    expect(toArabicActionError({ code: "23503", message: "" })).toMatch(/ارتباط/);
    expect(toArabicActionError({ code: "23514", message: "" })).toMatch(/غير مسموح/);
    expect(toArabicActionError({ code: "23502", message: "" })).toMatch(/تعبئة/);
  });

  it("maps RLS and permission errors", () => {
    expect(
      toArabicActionError({
        code: "42501",
        message: 'new row violates row-level security policy for table "profiles"',
      }),
    ).toBe("ليست لديك صلاحية لتنفيذ هذه العملية.");
  });

  it("maps auth/session errors", () => {
    expect(toArabicActionError(new Error("JWT expired"))).toMatch(/انتهت الجلسة/);
  });

  it("maps network and timeout errors", () => {
    expect(toArabicActionError(new Error("fetch failed"))).toMatch(/تعذّر الاتصال/);
    expect(toArabicActionError(new Error("request timed out"))).toMatch(/تعذّر الاتصال/);
  });

  it("maps oversized payloads", () => {
    expect(toArabicActionError(new Error("Payload too large"))).toBe(
      "حجم الملف كبير جداً.",
    );
  });

  it("keeps our own Arabic messages", () => {
    expect(toArabicActionError(new Error("الشركة غير موجودة"))).toBe("الشركة غير موجودة");
  });

  it("returns the caller fallback for unknown English errors", () => {
    expect(toArabicActionError(new Error("something odd happened"), "تعذّر الحفظ")).toBe(
      "تعذّر الحفظ",
    );
  });

  it("returns the generic message when no fallback is given", () => {
    expect(toArabicActionError({ message: "weird" })).toBe(GENERIC_ACTION_ERROR_AR);
    expect(toArabicActionError(undefined)).toBe(GENERIC_ACTION_ERROR_AR);
  });

  it("accepts plain strings", () => {
    expect(toArabicActionError("duplicate key", "x")).toBe("هذا السجل موجود مسبقاً.");
  });

  it("logs the original error server-side", () => {
    toArabicActionError({ code: "23505", message: "raw db text" });
    expect(console.error).toHaveBeenCalled();
  });
});
