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
  | "SITE_INSPECTOR"
  | "STAFF"
  | "VIEWER";

export function getRoleTier(role: string): RoleTier {
  if (role === "SYSTEM_ADMIN") return "SYSTEM_ADMIN";
  if (role === "ADMIN") return "ADMIN";
  if (role === "BRANCH_ADMIN") return "BRANCH_ADMIN";
  if (role === "GENERAL_MANAGER") return "GENERAL_MANAGER";
  if (role === "MANAGER") return "MANAGER";
  if (role === "SITE_INSPECTOR") return "SITE_INSPECTOR";
  if (role === "VIEWER") return "VIEWER";
  // STAFF + specialized staff roles (SALES, ENGINEER, ESTIMATOR, PROJECT_MANAGER, ACCOUNTANT)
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
    if (module === "dashboard" || module === "reports") return READ_ONLY;
    return BRANCH_ADM_OPS;
  }

  if (tier === "SITE_INSPECTOR") {
    if (module === "crm") return INSPECTOR_CRM;
    if (module === "dashboard" || module === "projects" || module === "reports") return READ_ONLY;
    if (module === "settings") return NO_ACCESS;
    return STAFF_READ;
  }

  if (tier === "VIEWER") return READ_ONLY;

  // STAFF tier (granular per-module rules)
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

  // 2. Validate role assignment authority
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
