/**
 * Validate a user-supplied redirect target and return it only if it is a path
 * on this site. Anything else (absolute URLs, protocol-relative `//host`,
 * backslash tricks, control characters) falls back to `fallback`.
 *
 * Guards against open redirects via `?redirectTo=` and `?next=`.
 */

const SAFE_BASE = "https://safe-redirect.invalid";
const MAX_LENGTH = 2048;
// Control characters (incl. tab/newline) that browsers strip inside URLs.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function safeInternalPath(
  value: string | null | undefined,
  fallback = "/portal",
): string {
  if (typeof value !== "string") return fallback;
  if (value.length === 0 || value.length > MAX_LENGTH) return fallback;
  if (CONTROL_CHARS.test(value)) return fallback;
  // Must be a single-slash absolute path: "//host" and "/\host" are rejected.
  if (!value.startsWith("/") || value[1] === "/" || value[1] === "\\") {
    return fallback;
  }

  // Final check: resolving against a fixed base must keep the same origin.
  try {
    const resolved = new URL(value, SAFE_BASE);
    if (resolved.origin !== SAFE_BASE) return fallback;
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return fallback;
  }
}
