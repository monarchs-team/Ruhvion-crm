export type AppModule =
  | "dashboard"
  | "crm"
  | "projects"
  | "finance"
  | "procurement"
  | "workforce"
  | "reports"
  | "settings";

export type AppAction = "view" | "create" | "edit" | "approve" | "delete" | "export";

export type RoleTier =
  | "SYSTEM_ADMIN"
  | "ADMIN"
  | "BRANCH_ADMIN"
  | "GENERAL_MANAGER"
  | "MANAGER"
  | "SALES"
  | "ENGINEER"
  | "ACCOUNTANT"
  | "PROJECT_MANAGER"
  | "ESTIMATOR"
  | "SITE_INSPECTOR"
  | "STAFF"
  | "VIEWER";

export type CrmPanelId =
  | "leads"
  | "enquiries"
  | "inspections"
  | "report_creation"
  | "bor"
  | "estimations"
  | "quotations"
  | "purchase_orders"
  | "activities";

export const ALL_CRM_PANELS: { id: CrmPanelId; label: string }[] = [
  { id: "leads", label: "1. Leads" },
  { id: "enquiries", label: "2. Enquiries" },
  { id: "inspections", label: "3. Site Inspections" },
  { id: "report_creation", label: "4. Report Creation" },
  { id: "bor", label: "5. BOR" },
  { id: "estimations", label: "6. Estimations" },
  { id: "quotations", label: "7. Quotations" },
  { id: "purchase_orders", label: "8. Purchase Orders (PO)" },
  { id: "activities", label: "9. Follow-ups" },
];

export type ExtraViewKey = "VIEW_ESTIMATION" | "VIEW_QUOTATION" | "VIEW_BOR";

export interface UserExtraAccess {
  panels?: CrmPanelId[];
  extraViews?: ExtraViewKey[];
  linkedEmployeeId?: string | null;
}

export const ROLE_LABELS: Record<string, string> = {
  BRANCH_ADMIN: "Branch Admin (Full Branch Access)",
  MANAGER: "Manager (Full Operations)",
  SALES: "Sales (Leads, Enquiries, Inspections, Follow-ups)",
  ENGINEER: "Engineer (Report, BOR, Estimation, Quotation)",
  ACCOUNTANT: "Accountant (View Est, BOR, Quote, PO + Finance)",
  PROJECT_MANAGER: "Project Manager (Projects, Work Orders, PO, Follow-ups)",
  ESTIMATOR: "Estimator (BOR & Estimations)",
  SITE_INSPECTOR: "Site Inspector (Inspections & Reports)",
  VIEWER: "Viewer (Read-Only)",
  ADMIN: "Company Admin (Full Access)",
  GENERAL_MANAGER: "General Manager (Company-Wide)",
  STAFF: "Staff (General Operations)",
  SYSTEM_ADMIN: "System Admin",
};

export const DEFAULT_CRM_PANELS_BY_ROLE: Record<string, CrmPanelId[]> = {
  SYSTEM_ADMIN: ALL_CRM_PANELS.map((p) => p.id),
  ADMIN: ALL_CRM_PANELS.map((p) => p.id),
  BRANCH_ADMIN: ALL_CRM_PANELS.map((p) => p.id),
  GENERAL_MANAGER: ALL_CRM_PANELS.map((p) => p.id),
  MANAGER: ALL_CRM_PANELS.map((p) => p.id),
  SALES: ["leads", "enquiries", "inspections", "activities"],
  ENGINEER: ["report_creation", "bor", "estimations", "quotations", "activities"],
  ACCOUNTANT: ["bor", "estimations", "quotations", "purchase_orders"],
  PROJECT_MANAGER: ["enquiries", "report_creation", "bor", "quotations", "purchase_orders", "activities"],
  ESTIMATOR: ["bor", "estimations"],
  SITE_INSPECTOR: ["enquiries", "inspections", "report_creation"],
  STAFF: ["leads", "enquiries", "inspections", "activities"],
  VIEWER: ALL_CRM_PANELS.map((p) => p.id),
};

export function normalizeExtraAccess(raw: unknown): UserExtraAccess {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const validPanelIds = new Set<string>(ALL_CRM_PANELS.map((p) => p.id));
  const panels = Array.isArray(obj.panels)
    ? obj.panels.filter((p): p is CrmPanelId => typeof p === "string" && validPanelIds.has(p))
    : undefined;
  const extraViews = Array.isArray(obj.extraViews)
    ? obj.extraViews.filter(
        (v): v is ExtraViewKey => v === "VIEW_ESTIMATION" || v === "VIEW_QUOTATION" || v === "VIEW_BOR",
      )
    : undefined;
  const linkedEmployeeId = typeof obj.linkedEmployeeId === "string" ? obj.linkedEmployeeId : null;
  return { panels, extraViews, linkedEmployeeId };
}

export function getAllowedCrmPanels(role: string, extraAccess?: UserExtraAccess | null): CrmPanelId[] {
  if (role === "SYSTEM_ADMIN" || role === "ADMIN") {
    return ALL_CRM_PANELS.map((p) => p.id);
  }
  const base =
    extraAccess?.panels && extraAccess.panels.length > 0
      ? [...extraAccess.panels]
      : [...(DEFAULT_CRM_PANELS_BY_ROLE[role] || DEFAULT_CRM_PANELS_BY_ROLE.VIEWER)];
  const set = new Set<CrmPanelId>(base);
  for (const ev of extraAccess?.extraViews || []) {
    if (ev === "VIEW_ESTIMATION") set.add("estimations");
    if (ev === "VIEW_QUOTATION") set.add("quotations");
    if (ev === "VIEW_BOR") set.add("bor");
  }
  return ALL_CRM_PANELS.map((p) => p.id).filter((id) => set.has(id));
}

export function getRoleTier(role: string): RoleTier {
  if (role === "SYSTEM_ADMIN") return "SYSTEM_ADMIN";
  if (role === "ADMIN") return "ADMIN";
  if (role === "BRANCH_ADMIN") return "BRANCH_ADMIN";
  if (role === "GENERAL_MANAGER") return "GENERAL_MANAGER";
  if (role === "MANAGER") return "MANAGER";
  if (role === "SALES") return "SALES";
  if (role === "ENGINEER") return "ENGINEER";
  if (role === "ACCOUNTANT") return "ACCOUNTANT";
  if (role === "PROJECT_MANAGER") return "PROJECT_MANAGER";
  if (role === "ESTIMATOR") return "ESTIMATOR";
  if (role === "SITE_INSPECTOR") return "SITE_INSPECTOR";
  if (role === "VIEWER") return "VIEWER";
  return "STAFF";
}

export interface ModulePermissions {
  view: boolean;
  create: boolean;
  edit: boolean;
  approve: boolean;
  delete: boolean;
  export: boolean;
}

const FULL: ModulePermissions = { view: true, create: true, edit: true, approve: true, delete: true, export: true };
const MGR: ModulePermissions = { view: true, create: true, edit: true, approve: true, delete: false, export: true };
const MGR_SETTINGS: ModulePermissions = { view: true, create: true, edit: true, approve: false, delete: false, export: true };
const BRANCH_ADM_OPS: ModulePermissions = { view: true, create: true, edit: true, approve: false, delete: false, export: true };
const BRANCH_ADM_SETTINGS: ModulePermissions = { view: true, create: true, edit: true, approve: false, delete: true, export: true };
const INSPECTOR_CRM: ModulePermissions = { view: true, create: true, edit: true, approve: false, delete: false, export: true };
const STAFF_OPS: ModulePermissions = { view: true, create: true, edit: true, approve: false, delete: false, export: true };
const STAFF_READ: ModulePermissions = { view: true, create: false, edit: false, approve: false, delete: false, export: false };
const READ_ONLY: ModulePermissions = { view: true, create: false, edit: false, approve: false, delete: false, export: true };
const NO_ACCESS: ModulePermissions = { view: false, create: false, edit: false, approve: false, delete: false, export: false };

export function getPermissionsForRole(role: string, module: AppModule): ModulePermissions {
  const tier = getRoleTier(role);

  if (tier === "SYSTEM_ADMIN" || tier === "ADMIN") return FULL;

  if (tier === "GENERAL_MANAGER") {
    return module === "settings" ? MGR_SETTINGS : MGR;
  }

  if (tier === "MANAGER") {
    return module === "settings" ? MGR_SETTINGS : MGR;
  }

  if (tier === "BRANCH_ADMIN") {
    if (module === "settings") return BRANCH_ADM_SETTINGS;
    return FULL;
  }

  if (tier === "SALES") {
    if (module === "crm") return STAFF_OPS;
    if (module === "dashboard" || module === "projects" || module === "reports") return READ_ONLY;
    if (module === "settings") return STAFF_READ;
    return NO_ACCESS;
  }

  if (tier === "ENGINEER" || tier === "ESTIMATOR") {
    if (module === "crm" || module === "projects") return STAFF_OPS;
    if (module === "dashboard" || module === "reports") return READ_ONLY;
    if (module === "settings") return STAFF_READ;
    return NO_ACCESS;
  }

  if (tier === "ACCOUNTANT") {
    if (module === "finance") return MGR;
    if (module === "procurement" || module === "workforce") return STAFF_OPS;
    if (module === "crm" || module === "projects" || module === "dashboard" || module === "reports") return READ_ONLY;
    if (module === "settings") return STAFF_READ;
    return READ_ONLY;
  }

  if (tier === "PROJECT_MANAGER") {
    if (module === "projects") return MGR;
    if (module === "crm" || module === "procurement" || module === "workforce") return STAFF_OPS;
    if (module === "dashboard" || module === "reports") return READ_ONLY;
    if (module === "settings") return STAFF_READ;
    return READ_ONLY;
  }

  if (tier === "SITE_INSPECTOR") {
    if (module === "crm") return INSPECTOR_CRM;
    if (module === "dashboard" || module === "projects" || module === "reports") return READ_ONLY;
    if (module === "settings" || module === "finance") return NO_ACCESS;
    return STAFF_READ;
  }

  if (tier === "VIEWER") return module === "finance" ? NO_ACCESS : READ_ONLY;

  // STAFF tier (granular per-module rules)
  if (module === "finance") return NO_ACCESS;
  if (module === "dashboard" || module === "reports") return READ_ONLY;
  if (module === "settings") return STAFF_READ;

  return STAFF_OPS;
}

export function canPerform(role: string, module: AppModule, action: AppAction): boolean {
  return getPermissionsForRole(role, module)[action];
}

export function buildPermissionMap(role: string): Record<AppModule, ModulePermissions> {
  const modules: AppModule[] = ["dashboard", "crm", "projects", "finance", "procurement", "workforce", "reports", "settings"];
  return Object.fromEntries(modules.map((m) => [m, getPermissionsForRole(role, m)])) as Record<AppModule, ModulePermissions>;
}

export function isPlatformAdmin(role: string, isSystemAdmin = false): boolean {
  return isSystemAdmin || role === "SYSTEM_ADMIN";
}

export function hasCompanyWideBranchAccess(
  role: string,
  isSystemAdmin = false,
  allBranchesAccess = false,
): boolean {
  if (isSystemAdmin || role === "SYSTEM_ADMIN" || role === "ADMIN" || role === "GENERAL_MANAGER") {
    return true;
  }
  return allBranchesAccess;
}

export function canManageWorkspaceUsers(role: string, isSystemAdmin = false): boolean {
  return (
    isSystemAdmin ||
    role === "SYSTEM_ADMIN" ||
    role === "ADMIN" ||
    role === "GENERAL_MANAGER" ||
    role === "BRANCH_ADMIN"
  );
}

export function canAssignRole(
  actorRole: string,
  actorIsSystemAdmin: boolean,
  targetRole: string,
): boolean {
  if (targetRole === "SYSTEM_ADMIN") {
    return actorIsSystemAdmin || actorRole === "SYSTEM_ADMIN";
  }
  if (actorIsSystemAdmin || actorRole === "SYSTEM_ADMIN" || actorRole === "ADMIN") {
    return true;
  }
  if (actorRole === "GENERAL_MANAGER") {
    return targetRole !== "ADMIN";
  }
  if (actorRole === "BRANCH_ADMIN") {
    return !["ADMIN", "GENERAL_MANAGER"].includes(targetRole);
  }
  return false;
}

/**
 * Whether the actor may change an existing member (role, access, or status).
 * The target's CURRENT role decides this: nobody can change a member whose role they could not assign.
 */
export function canModifyMember(
  actorRole: string,
  actorIsSystemAdmin: boolean,
  targetCurrentRole: string,
  targetIsSystemAdmin = false,
): boolean {
  if (targetIsSystemAdmin && !isPlatformAdmin(actorRole, actorIsSystemAdmin)) return false;
  return canAssignRole(actorRole, actorIsSystemAdmin, targetCurrentRole);
}

/** Salaries, allowances, hourly rates, labour cost per person, and payroll. */
export function canViewSalaries(role: string, isSystemAdmin = false): boolean {
  return isSystemAdmin || role === "ACCOUNTANT" || canPerform(role, "workforce", "approve");
}

export function canViewFinance(role: string, isSystemAdmin = false): boolean {
  return isSystemAdmin || canPerform(role, "finance", "view");
}

/** Audit entries include payment and payroll amounts, so they need more than report access. */
export function canViewAuditTrail(role: string, isSystemAdmin = false): boolean {
  return isSystemAdmin || canPerform(role, "settings", "edit") || canPerform(role, "finance", "approve");
}

export function canApproveEstimationStage(
  role: string,
  stage: "MANAGER" | "GENERAL_MANAGER",
  isSystemAdmin = false,
): boolean {
  if (isSystemAdmin || role === "SYSTEM_ADMIN" || role === "ADMIN") return true;
  if (stage === "MANAGER") return role === "MANAGER";
  if (stage === "GENERAL_MANAGER") return role === "GENERAL_MANAGER";
  return false;
}

export function canApproveQuotation(role: string, isSystemAdmin = false): boolean {
  return (
    isSystemAdmin ||
    role === "SYSTEM_ADMIN" ||
    role === "ADMIN" ||
    role === "MANAGER" ||
    role === "GENERAL_MANAGER"
  );
}

export function isCompanyWideRole(role: string): boolean {
  return role === "SYSTEM_ADMIN" || role === "ADMIN" || role === "GENERAL_MANAGER";
}

export interface NewMembershipBranchInput {
  targetRole: string;
  requestedBranchIds: string[];
  explicitAllBranchesAccess?: boolean;
  actorAllBranchesAccess: boolean;
  actorAllowedBranchIds: string[];
  companyValidBranchIds: string[];
}

export type NewMembershipBranchResult =
  | { ok: true; allBranchesAccess: boolean; assignedBranchIds: string[] }
  | { ok: false; status: number; error: string };

export function resolveNewMembershipBranchPolicy(input: NewMembershipBranchInput): NewMembershipBranchResult {
  const uniqueBranchIds = Array.from(new Set(input.requestedBranchIds.filter(Boolean)));

  const validSet = new Set(input.companyValidBranchIds);
  for (const bid of uniqueBranchIds) {
    if (!validSet.has(bid)) {
      return { ok: false, status: 403, error: "One or more selected branches do not belong to this company" };
    }
  }

  if (!input.actorAllBranchesAccess) {
    if (uniqueBranchIds.length === 0 || uniqueBranchIds.some((bid) => !input.actorAllowedBranchIds.includes(bid))) {
      return { ok: false, status: 403, error: "Branch Admin can only assign users to their own permitted branches" };
    }
    return { ok: true, allBranchesAccess: false, assignedBranchIds: uniqueBranchIds };
  }

  if (isCompanyWideRole(input.targetRole)) {
    const allBranches = input.explicitAllBranchesAccess ?? (uniqueBranchIds.length === 0);
    return {
      ok: true,
      allBranchesAccess: allBranches,
      assignedBranchIds: allBranches ? [] : uniqueBranchIds,
    };
  }

  if (uniqueBranchIds.length === 0) {
    return {
      ok: false,
      status: 400,
      error: `At least one branch must be assigned for role ${input.targetRole}`,
    };
  }

  return {
    ok: true,
    allBranchesAccess: input.explicitAllBranchesAccess === true,
    assignedBranchIds: uniqueBranchIds,
  };
}

export interface RoleChangePolicyInput {
  actorUserId: string;
  actorRole: string;
  actorIsSystemAdmin: boolean;
  actorAllBranchesAccess: boolean;
  actorAllowedBranchIds: string[];
  targetUserId: string;
  targetCurrentRole: string;
  targetIsSystemAdmin?: boolean;
  targetCurrentAllBranchesAccess: boolean;
  targetCurrentBranchIds: string[];
  newRole: string;
  requestedBranchIds?: string[];
  explicitAllBranchesAccess?: boolean;
  companyValidBranchIds: string[];
  defaultBranchId: string | null;
}

export type RoleChangePolicyResult =
  | { ok: true; allBranchesAccess: boolean; assignedBranchIds: string[]; shouldUpdateBranches: boolean }
  | { ok: false; status: number; error: string };

export function resolveRoleChangePolicy(input: RoleChangePolicyInput): RoleChangePolicyResult {
  // 1. Prevent self-role / self-branch escalation for all non-platform-admin users
  if (input.targetUserId === input.actorUserId && !isPlatformAdmin(input.actorRole, input.actorIsSystemAdmin)) {
    return {
      ok: false,
      status: 403,
      error: "Users cannot modify their own role or branch assignments",
    };
  }

  // 2. Protect members who outrank the actor, whatever the new role is
  if (!canModifyMember(input.actorRole, input.actorIsSystemAdmin, input.targetCurrentRole, input.targetIsSystemAdmin)) {
    return {
      ok: false,
      status: 403,
      error: `Your role (${input.actorRole}) cannot modify a member with role ${input.targetCurrentRole}`,
    };
  }

  // 2b. Validate role assignment authority
  if (!canAssignRole(input.actorRole, input.actorIsSystemAdmin, input.newRole)) {
    return {
      ok: false,
      status: 403,
      error: `Your role (${input.actorRole}) cannot assign role ${input.newRole}`,
    };
  }

  // 3. Branch-restricted actor scope check on target user
  if (!input.actorAllBranchesAccess) {
    if (
      input.targetCurrentAllBranchesAccess ||
      input.targetCurrentBranchIds.some((bid) => !input.actorAllowedBranchIds.includes(bid))
    ) {
      return {
        ok: false,
        status: 403,
        error: "Branch Admin cannot modify users outside their permitted branches",
      };
    }
  }

  const branchIdsProvided = input.requestedBranchIds !== undefined;
  const candidateBranchIds = Array.from(
    new Set((branchIdsProvided ? input.requestedBranchIds! : input.targetCurrentBranchIds).filter(Boolean)),
  );

  // 4. Validate every branch belongs to current company
  const validSet = new Set(input.companyValidBranchIds);
  for (const bid of candidateBranchIds) {
    if (!validSet.has(bid)) {
      return {
        ok: false,
        status: 403,
        error: "One or more selected branches do not belong to this company",
      };
    }
  }

  // 5. Branch-restricted actor can only assign their own permitted branches
  if (!input.actorAllBranchesAccess) {
    if (candidateBranchIds.length === 0 || candidateBranchIds.some((bid) => !input.actorAllowedBranchIds.includes(bid))) {
      return {
        ok: false,
        status: 403,
        error: "Branch Admin can only assign users to their own permitted branches",
      };
    }
    return {
      ok: true,
      allBranchesAccess: false,
      assignedBranchIds: candidateBranchIds,
      shouldUpdateBranches: branchIdsProvided,
    };
  }

  // 6. Company-wide roles (ADMIN, GENERAL_MANAGER, SYSTEM_ADMIN)
  if (isCompanyWideRole(input.newRole)) {
    const allBranches = input.explicitAllBranchesAccess ?? (candidateBranchIds.length === 0);
    return {
      ok: true,
      allBranchesAccess: allBranches,
      assignedBranchIds: allBranches ? [] : candidateBranchIds,
      shouldUpdateBranches: branchIdsProvided,
    };
  }

  // 7. Branch-restricted roles (BRANCH_ADMIN, SITE_INSPECTOR, MANAGER, STAFF, VIEWER, etc.)
  // Never retain allBranchesAccess = true when downgrading from ADMIN/GENERAL_MANAGER
  let resolvedBranchIds = candidateBranchIds;
  let shouldUpdateBranches = branchIdsProvided;

  if (resolvedBranchIds.length === 0) {
    if (input.defaultBranchId && validSet.has(input.defaultBranchId)) {
      resolvedBranchIds = [input.defaultBranchId];
      shouldUpdateBranches = true;
    } else {
      return {
        ok: false,
        status: 400,
        error: `At least one branch must be assigned for role ${input.newRole}`,
      };
    }
  }

  return {
    ok: true,
    allBranchesAccess: false,
    assignedBranchIds: resolvedBranchIds,
    shouldUpdateBranches,
  };
}
