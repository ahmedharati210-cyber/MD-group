import { describe, expect, it } from "vitest";
import { safeInternalPath } from "./safe-redirect";

describe("safeInternalPath", () => {
  it("keeps normal in-app paths, query and hash", () => {
    expect(safeInternalPath("/portal")).toBe("/portal");
    expect(safeInternalPath("/portal/employees/abc")).toBe("/portal/employees/abc");
    expect(safeInternalPath("/portal/employees?q=a@b.com#top")).toBe(
      "/portal/employees?q=a@b.com#top",
    );
  });

  it("falls back for absolute and scheme URLs", () => {
    expect(safeInternalPath("https://evil.com")).toBe("/portal");
    expect(safeInternalPath("http://evil.com/x")).toBe("/portal");
    expect(safeInternalPath("javascript:alert(1)")).toBe("/portal");
    expect(safeInternalPath("evil.com")).toBe("/portal");
  });

  it("falls back for protocol-relative and backslash tricks", () => {
    expect(safeInternalPath("//evil.com")).toBe("/portal");
    expect(safeInternalPath("/\\evil.com")).toBe("/portal");
    expect(safeInternalPath("\\\\evil.com")).toBe("/portal");
    expect(safeInternalPath("/\t/evil.com")).toBe("/portal");
    expect(safeInternalPath("/\n/evil.com")).toBe("/portal");
  });

  it("falls back for @-authority style input, and keeps @ as a local path", () => {
    expect(safeInternalPath("@evil.com")).toBe("/portal");
    // With a leading slash this is a same-site path, not an authority.
    expect(safeInternalPath("/@evil.com")).toBe("/@evil.com");
  });

  it("falls back for empty, missing and non-string input", () => {
    expect(safeInternalPath("")).toBe("/portal");
    expect(safeInternalPath(undefined)).toBe("/portal");
    expect(safeInternalPath(null)).toBe("/portal");
    expect(safeInternalPath(["/portal"] as unknown as string)).toBe("/portal");
  });

  it("uses a custom fallback when provided", () => {
    expect(safeInternalPath("//evil.com", "")).toBe("");
    expect(safeInternalPath(undefined, "/login")).toBe("/login");
  });

  it("rejects oversized input", () => {
    expect(safeInternalPath("/" + "a".repeat(3000))).toBe("/portal");
  });
});
