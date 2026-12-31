import { canPerform, canViewDirectory, getAllowedCrmPanels, type CrmPanelId, type UserExtraAccess } from "./permissions";

export type NameListJob = "lead" | "enquiry" | "followup" | "client";

const PANEL_OF: Record<Exclude<NameListJob, "client">, CrmPanelId> = { lead: "leads", enquiry: "enquiries", followup: "activities" };

/** The CRM work a person may do with their role and panels from User Management. Name lists show only these people. */
export function crmJobsOf(role: string, extraAccess?: UserExtraAccess | null): NameListJob[] {
  // A Site Inspector only records their own visits, and someone who can't save changes can't be given work.
  if (role === "SITE_INSPECTOR" || !canPerform(role, "crm", "create")) return [];
  const panels = getAllowedCrmPanels(role, extraAccess);
  const jobs = (Object.keys(PANEL_OF) as (keyof typeof PANEL_OF)[]).filter((job) => panels.includes(PANEL_OF[job])) as NameListJob[];
  return canViewDirectory(role) ? [...jobs, "client"] : jobs;
}

const VISITING_ROLES = new Set(["SITE_INSPECTOR", "ENGINEER", "PROJECT_ENGINEER", "PROJECT_MANAGER"]);

/** Sign-ins that go to site visits. */
export const canVisitSites = (role: string) => VISITING_ROLES.has(role);

/** Employees whose job in Workforce covers a site visit. */
export const isVisitingJob = (designation?: string | null) => /inspect|engineer|survey|supervis|foreman|project manager/i.test(designation || "");

/** Employees eligible for Project / Site / Technical Engineer assignment (excludes Accountant, HR, Sales, etc.). */
export const isEngineerJob = (designation?: string | null) => /engineer|technical/i.test(designation || "");
