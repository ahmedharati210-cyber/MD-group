import { ArrowRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/portal/PageHeader";
import { NewEmployeeForm } from "./new-employee-form";
import { FilteredListBackLink } from "@/components/portal/list-filters";
import { LIST_FILTER_KEYS } from "@/lib/portal-list-filters";
import { getShellCompanyIdForProfile } from "@/lib/portal-active-company";

export const metadata = { title: "إضافة موظف" };

export default async function NewEmployeePage() {
  const { profile } = await requireRole(["md_admin", "company_manager"]);

  const supabase = await createSupabaseServerClient();
  const { data: companies } = await supabase
    .from("companies")
    .select("id, name_ar")
    .order("name_ar");

  // Managers are locked to their company; MD admins default to the active shell company.
  const defaultCompanyId =
    profile.role === "company_manager"
      ? profile.company_id
      : await getShellCompanyIdForProfile(profile);

  return (
    <div className="max-w-3xl">
      <FilteredListBackLink
        path="/portal/employees"
        keys={LIST_FILTER_KEYS.employees}
        className="inline-flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 mb-3"
      >
        <ArrowRight className="w-4 h-4" />
        العودة إلى القائمة
      </FilteredListBackLink>
      <PageHeader
        title="إضافة موظف جديد"
        description="سيتم إنشاء حساب تسجيل دخول للموظف وإرساله للمدير."
      />
      <NewEmployeeForm
        companies={companies ?? []}
        currentRole={profile.role}
        currentCompanyId={defaultCompanyId}
      />
    </div>
  );
}
