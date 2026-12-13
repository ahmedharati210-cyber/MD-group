import { describe, expect, it } from "vitest";
import {
  buildEmployeeSnapshot,
  changedEditKeys,
  findEditConflicts,
  parseEmployeeSnapshot,
  readSubmittedEdit,
  type EditKey,
} from "@/lib/employees/employee-update";
import type { Profile } from "@/types/db";

function profile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    full_name: "سالم محمد",
    phone: "0911111111",
    role: "employee",
    company_id: "11111111-1111-4111-8111-111111111111",
    job_title: "فني",
    national_id: null,
    hired_at: "2024-01-05",
    is_active: true,
    avatar_url: null,
    is_super_admin: false,
    project_notifications_enabled: false,
    testing_access_enabled: false,
    created_at: "2024-01-01T00:00:00Z",
    date_of_birth: null,
    gender: null,
    nationality: null,
    address: null,
    department: null,
    contract_type: null,
    contract_end_date: null,
    passport_number: null,
    blood_type: null,
    education_level: null,
    emergency_contact_name: null,
    emergency_contact_phone: null,
    emergency_contact_relationship: null,
    hr_notes: null,
    external_employee_number: null,
    ...overrides,
  };
}

/** Builds the FormData the edit form would post for a given set of values. */
function postedForm(
  values: Record<string, string>,
  opts: { active?: boolean; snapshot: string } ,
): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  if (opts.active) fd.set("is_active", "on");
  fd.set("snapshot", opts.snapshot);
  return fd;
}

describe("buildEmployeeSnapshot / parseEmployeeSnapshot", () => {
  it("round-trips through JSON and stores nulls as empty strings", () => {
    const snap = buildEmployeeSnapshot(profile());
    expect(snap.phone).toBe("0911111111");
    expect(snap.address).toBe("");
    expect(snap.is_active).toBe("1");

    const parsed = parseEmployeeSnapshot(JSON.stringify(snap));
    expect(parsed).toEqual(snap);
  });

  it("rejects missing, malformed or non-string snapshots", () => {
    expect(parseEmployeeSnapshot(null)).toBeNull();
    expect(parseEmployeeSnapshot("not json")).toBeNull();
    expect(parseEmployeeSnapshot("[]")).toBeNull();
    expect(parseEmployeeSnapshot(JSON.stringify({ phone: 1 }))).toBeNull();
  });
});

describe("stale edit protection", () => {
  it("does not write fields the user did not change, even if the page is stale", () => {
    // Admin A opens the page: phone = 0911111111.
    const snap = buildEmployeeSnapshot(profile());
    // Admin B later changes the phone in the database (not reflected in A's page).
    // Admin A only edits the job title and posts the unchanged phone back.
    const fd = postedForm(
      { ...snap, full_name: "سالم محمد", job_title: "مهندس" },
      { active: true, snapshot: JSON.stringify(snap) },
    );

    const submitted = readSubmittedEdit(fd);
    const changed = changedEditKeys(submitted, snap);
    expect(changed).toEqual(["job_title"]);
    expect(changed).not.toContain("phone");

    // Live row has B's new phone; A's save must not conflict on an untouched field.
    const liveRow = { ...profile(), phone: "0922222222" } as unknown as Record<string, unknown>;
    expect(findEditConflicts(changed, snap, liveRow)).toEqual([]);
  });

  it("refuses a change to a field another user already changed", () => {
    const snap = buildEmployeeSnapshot(profile());
    // A edits the phone; B already changed it to 0922222222 after A opened the page.
    const fd = postedForm(
      { ...snap, phone: "0933333333" },
      { active: true, snapshot: JSON.stringify(snap) },
    );
    const changed = changedEditKeys(readSubmittedEdit(fd), snap);
    const liveRow = { ...profile(), phone: "0922222222" } as unknown as Record<string, unknown>;

    expect(changed).toEqual(["phone"]);
    expect(findEditConflicts(changed, snap, liveRow)).toEqual<EditKey[]>(["phone"]);
  });

  it("treats an unchecked is_active checkbox as a change to inactive", () => {
    const snap = buildEmployeeSnapshot(profile());
    const fd = postedForm({ ...snap }, { active: false, snapshot: JSON.stringify(snap) });
    expect(changedEditKeys(readSubmittedEdit(fd), snap)).toEqual(["is_active"]);
  });
});

describe("readSubmittedEdit", () => {
  it("ignores fields that are not present in the form (disabled or hidden for this user)", () => {
    const snap = buildEmployeeSnapshot(profile());
    // Manager: role select and company select are disabled, so they are absent.
    const fd = postedForm({ full_name: "سالم" }, { active: true, snapshot: JSON.stringify(snap) });
    const submitted = readSubmittedEdit(fd);
    expect(submitted).not.toHaveProperty("role");
    expect(submitted).not.toHaveProperty("company_id");
    expect(submitted).not.toHaveProperty("hr_notes");
    expect(submitted.is_active).toBe("1");
  });

  it("does not report a change when a blank field stays blank", () => {
    const snap = buildEmployeeSnapshot(profile());
    const fd = postedForm({ ...snap, address: "   " }, { active: true, snapshot: JSON.stringify(snap) });
    expect(changedEditKeys(readSubmittedEdit(fd), snap)).not.toContain("address");
  });
});
