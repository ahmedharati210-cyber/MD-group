/**
 * Convert a database / Supabase / network error into a short, user-safe Arabic
 * message for server actions and route handlers.
 *
 * - The original error is logged on the server only (never returned to the UI).
 * - Messages that already contain Arabic text come from our own code and are
 *   returned as-is.
 * - Unknown errors return the caller's Arabic fallback.
 *
 * Pure function (no server-only imports) so it can be unit-tested.
 */

export const GENERIC_ACTION_ERROR_AR = "حدث خطأ غير متوقع. حاول مرة أخرى.";

const ARABIC_CHARS = /[\u0600-\u06FF]/;

type ErrorFields = { code?: string; message: string };

function readErrorFields(error: unknown): ErrorFields {
  if (typeof error === "string") return { message: error };
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const code = typeof record.code === "string" ? record.code : undefined;
    const message = typeof record.message === "string" ? record.message : "";
    return { code, message };
  }
  return { message: "" };
}

/**
 * Map an unknown error to an Arabic message. Logs the original error server-side.
 *
 * @param error - The thrown or returned error (Supabase, Postgres, Error, string).
 * @param fallback - Arabic message to use when the error is not recognized.
 */
export function toArabicActionError(
  error: unknown,
  fallback: string = GENERIC_ACTION_ERROR_AR,
): string {
  const { code, message } = readErrorFields(error);
  console.error("[action-error]", code ?? "-", message || error);

  // Our own Arabic messages (e.g. thrown in app code) are safe to show.
  if (message && ARABIC_CHARS.test(message)) return message;

  if (code === "23505" || /duplicate key|already exists|unique constraint/i.test(message)) {
    return "هذا السجل موجود مسبقاً.";
  }
  if (code === "23503" || /foreign key/i.test(message)) {
    return "لا يمكن إتمام العملية لارتباط السجل ببيانات أخرى.";
  }
  if (code === "23514" || /check constraint/i.test(message)) {
    return "قيمة غير مسموح بها. تحقق من البيانات المدخلة.";
  }
  if (code === "23502" || /null value in column/i.test(message)) {
    return "يرجى تعبئة جميع الحقول المطلوبة.";
  }
  if (
    code === "42501" ||
    /row-level security|permission denied|not allowed/i.test(message)
  ) {
    return "ليست لديك صلاحية لتنفيذ هذه العملية.";
  }
  if (/jwt|not authenticated|auth session|refresh token/i.test(message)) {
    return "انتهت الجلسة. سجّل الدخول مرة أخرى.";
  }
  if (/fetch failed|network|timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED/i.test(message)) {
    return "تعذّر الاتصال بالخادم. حاول مرة أخرى.";
  }
  if (/payload too large|file size|too large/i.test(message)) {
    return "حجم الملف كبير جداً.";
  }

  return fallback;
}
