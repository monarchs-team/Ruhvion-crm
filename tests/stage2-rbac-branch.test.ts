import test from "node:test";
import assert from "node:assert/strict";
import { Role } from "@prisma/client";
import {
  ALL_CRM_PANELS,
  canViewPrices,
  canViewSalaries,
  getAllowedCrmPanels,
  needsApprovalReason,
  buildPermissionMap,
  canApproveEstimationStage,
  canApproveQuotation,
  canAssignRole,
  canManageWorkspaceUsers,
  canModifyMember,
  canPerform,
  canViewDirectory,
  canViewAuditTrail,
  canViewFinance,
  hasCompanyWideBranchAccess,
  isPlatformAdmin,
  resolveNewMembershipBranchPolicy,
  resolveRoleChangePolicy,
  type AppModule,
} from "../src/lib/permissions";
import {
  canAccessBranchRecord,
  getBranchFilter,
  hashToken,
  resolveBranchIdForWrite,
  slugifyCompanyName,
} from "../src/lib/auth";
import { verifySameOrigin } from "../src/lib/security";
import { prisma } from "../src/lib/prisma";
import { PATCH as settingsPatch, POST as settingsPost } from "../src/app/api/v1/settings/route";

test("Role enum includes all Stage 2 roles and preserves legacy roles", () => {
  const expectedRoles = [
    "SYSTEM_ADMIN",
    "ADMIN",
    "BRANCH_ADMIN",
    "GENERAL_MANAGER",
    "MANAGER",
    "SITE_INSPECTOR",
    "STAFF",
    "SALES",
    "ENGINEER",
    "ESTIMATOR",
    "PROJECT_MANAGER",
    "ACCOUNTANT",
    "VIEWER",
  ];
  for (const r of expectedRoles) {
    assert.ok(r in Role, `Missing Role enum value: ${r}`);
  }
});

test("Prisma client exposes ApprovalHistory, WorkflowTransitionLog, and MembershipBranch delegates", () => {
  assert.equal(typeof prisma.approvalHistory.create, "function");
  assert.equal(typeof prisma.workflowTransitionLog.create, "function");
  assert.equal(typeof prisma.membershipBranch.create, "function");
});

test("SYSTEM_ADMIN and BRANCH_ADMIN are strictly separated", () => {
  assert.equal(isPlatformAdmin("SYSTEM_ADMIN", false), true);
  assert.equal(isPlatformAdmin("BRANCH_ADMIN", false), false);

  // A Branch Admin has a Company Admin's rights, but is no System Admin
  assert.equal(canAssignRole("BRANCH_ADMIN", false, "SYSTEM_ADMIN"), false);
  assert.equal(canAssignRole("BRANCH_ADMIN", false, "ADMIN"), true);
  assert.equal(canAssignRole("BRANCH_ADMIN", false, "GENERAL_MANAGER"), true);
  assert.equal(canAssignRole("BRANCH_ADMIN", false, "SITE_INSPECTOR"), true);
  assert.equal(canAssignRole("BRANCH_ADMIN", false, "STAFF"), true);

  // Only SYSTEM_ADMIN can assign SYSTEM_ADMIN
  assert.equal(canAssignRole("ADMIN", false, "SYSTEM_ADMIN"), false);
  assert.equal(canAssignRole("GENERAL_MANAGER", false, "SYSTEM_ADMIN"), false);
  assert.equal(canAssignRole("SYSTEM_ADMIN", true, "SYSTEM_ADMIN"), true);

  // A Branch Admin reaches every branch, a Manager only their own
  assert.equal(hasCompanyWideBranchAccess("BRANCH_ADMIN", false, false), true);
  assert.equal(hasCompanyWideBranchAccess("MANAGER", false, false), false);
  assert.equal(hasCompanyWideBranchAccess("SYSTEM_ADMIN", true, false), true);
  assert.equal(hasCompanyWideBranchAccess("GENERAL_MANAGER", false, false), true);
});

test("All 7 required roles enforce expected module permissions and approval gates", () => {
  const modules: AppModule[] = ["dashboard", "crm", "projects", "finance", "procurement", "workforce", "reports", "settings"];

  // SYSTEM_ADMIN: full access across all modules
  for (const m of modules) {
    assert.equal(canPerform("SYSTEM_ADMIN", m, "view"), true);
    assert.equal(canPerform("SYSTEM_ADMIN", m, "delete"), true);
  }

  // BRANCH_ADMIN: full access, including both estimation stages and quotation approval
  assert.equal(canPerform("BRANCH_ADMIN", "crm", "create"), true);
  assert.equal(canPerform("BRANCH_ADMIN", "crm", "approve"), true);
  assert.equal(canPerform("BRANCH_ADMIN", "settings", "create"), true);
  assert.equal(canManageWorkspaceUsers("BRANCH_ADMIN"), true);
  assert.equal(canApproveEstimationStage("BRANCH_ADMIN", "MANAGER"), true);
  assert.equal(canApproveEstimationStage("BRANCH_ADMIN", "GENERAL_MANAGER"), true);
  assert.equal(needsApprovalReason("BRANCH_ADMIN"), false);
  assert.equal(needsApprovalReason("GENERAL_MANAGER"), false);
  assert.equal(getAllowedCrmPanels("BRANCH_ADMIN", { panels: ["leads"] }).length, ALL_CRM_PANELS.length);
  assert.equal(canApproveQuotation("BRANCH_ADMIN"), true);

  // SITE_INSPECTOR: CRM view/create/edit only (API further limits to inspection/activity), no approve/delete/settings
  assert.equal(canPerform("SITE_INSPECTOR", "crm", "view"), true);
  assert.equal(canPerform("SITE_INSPECTOR", "crm", "create"), true);
  assert.equal(canPerform("SITE_INSPECTOR", "crm", "edit"), true);
  assert.equal(canPerform("SITE_INSPECTOR", "crm", "approve"), false);
  assert.equal(canPerform("SITE_INSPECTOR", "crm", "delete"), false);
  assert.equal(canPerform("SITE_INSPECTOR", "settings", "view"), false);
  assert.equal(canApproveQuotation("SITE_INSPECTOR"), false);
  // Everything after the PO, and the client and vendor lists, stay closed to them.
  for (const m of ["projects", "procurement", "workforce", "reports", "finance"] as const) assert.equal(canPerform("SITE_INSPECTOR", m, "view"), false);
  assert.equal(canViewDirectory("SITE_INSPECTOR"), false);
  assert.equal(canViewDirectory("SALES"), true);
  assert.equal(canViewDirectory("HR"), false);

  // MANAGER: Stage 1 estimation approval + quotation approval
  assert.equal(canApproveEstimationStage("MANAGER", "MANAGER"), true);
  assert.equal(canApproveEstimationStage("MANAGER", "GENERAL_MANAGER"), false);
  assert.equal(canApproveQuotation("MANAGER"), true);

  // GENERAL_MANAGER: Stage 2 estimation approval + quotation approval
  assert.equal(canApproveEstimationStage("GENERAL_MANAGER", "GENERAL_MANAGER"), true);
  assert.equal(canApproveEstimationStage("GENERAL_MANAGER", "MANAGER"), false);
  assert.equal(canApproveQuotation("GENERAL_MANAGER"), true);

  // STAFF & VIEWER
  assert.equal(canPerform("STAFF", "crm", "create"), true);
  assert.equal(canPerform("STAFF", "crm", "approve"), false);
  assert.equal(canPerform("STAFF", "settings", "edit"), false);
  assert.equal(canPerform("VIEWER", "crm", "view"), true);
  assert.equal(canPerform("VIEWER", "crm", "create"), false);
  assert.equal(canPerform("VIEWER", "projects", "view"), true);
});

test("Project Engineer and HR open only their own modules and never see prices", () => {
  const open = (role: string) => Object.entries(buildPermissionMap(role)).filter(([, p]) => p.view).map(([m]) => m);
  assert.deepEqual(open("PROJECT_ENGINEER"), ["dashboard", "projects"]);
  assert.deepEqual(open("HR"), ["dashboard", "workforce"]);
  assert.equal(canPerform("PROJECT_ENGINEER", "projects", "approve"), false);
  assert.equal(canPerform("HR", "workforce", "delete"), false);
  assert.equal(canViewSalaries("HR"), true);
  assert.equal(canViewSalaries("PROJECT_ENGINEER"), false);
  for (const role of ["PROJECT_ENGINEER", "HR"]) {
    assert.deepEqual(getAllowedCrmPanels(role, { panels: ["quotations"], extraViews: ["VIEW_ESTIMATION"] }), []);
    assert.equal(canViewPrices(role, false, { panels: ["quotations"] }), false);
  }
  assert.equal(canViewPrices("STAFF"), false);
  assert.equal(canViewPrices("SITE_INSPECTOR"), false);
  assert.equal(canViewPrices("STAFF", false, { extraViews: ["VIEW_QUOTATION"] }), true);
  assert.equal(canViewPrices("BRANCH_ADMIN"), true);
});

test("An Engineer has no estimations, quotations or prices, whatever panels are saved for them", () => {
  const saved = { panels: ["estimations" as const, "quotations" as const, "purchase_orders" as const], extraViews: ["VIEW_ESTIMATION" as const, "VIEW_QUOTATION" as const] };
  assert.deepEqual(getAllowedCrmPanels("ENGINEER"), ["report_creation", "bor", "activities"]);
  assert.deepEqual(getAllowedCrmPanels("ENGINEER", saved), ["report_creation", "bor", "activities"]);
  assert.equal(canViewPrices("ENGINEER", false, saved), false);
});

test("Legacy user memberships remain backward-compatible", () => {
  const legacyRoles = ["ADMIN", "MANAGER", "STAFF", "SALES", "ENGINEER", "ESTIMATOR", "PROJECT_MANAGER", "ACCOUNTANT", "VIEWER"];
  for (const r of legacyRoles) {
    const map = buildPermissionMap(r);
    assert.equal(map.dashboard.view, true, `Legacy role ${r} should view dashboard`);
    assert.equal(map.crm.view, true, `Legacy role ${r} should view crm`);
    // With allBranchesAccess=true (schema default), legacy users retain company-wide access until scoped
    assert.equal(hasCompanyWideBranchAccess(r, false, true), true);
  }
  assert.equal(canPerform("SALES", "crm", "create"), true);
  assert.equal(canPerform("ENGINEER", "projects", "edit"), true);
  assert.equal(canPerform("ACCOUNTANT", "finance", "create"), true);
});

test("Cross-branch isolation blocks unauthorized branch reads, writes, updates, and deletes", () => {
  const branchAdminDubai = {
    allBranchesAccess: false,
    allowedBranchIds: ["branch-dubai"],
    defaultBranchId: "branch-hq",
  };
  const inspectorAbuDhabi = {
    allBranchesAccess: false,
    allowedBranchIds: ["branch-abudhabi"],
    defaultBranchId: "branch-hq",
  };

  // Query filtering across CRM / Projects / Dashboard / Reports
  const dubaiFilter = getBranchFilter(branchAdminDubai);
  assert.ok("where" in dubaiFilter);
  assert.deepEqual(dubaiFilter.where, { branchId: { in: ["branch-dubai"] } });

  // Cross-branch query param is rejected with 403
  const crossQuery = getBranchFilter(branchAdminDubai, "branch-abudhabi");
  assert.ok("error" in crossQuery);
  assert.equal(crossQuery.error.status, 403);

  // Record-level access checks (simulating PATCH/DELETE on Enquiry, Inspection, Estimation, BOQ, Quotation, Project)
  assert.equal(canAccessBranchRecord(branchAdminDubai, "branch-dubai"), true);
  assert.equal(canAccessBranchRecord(branchAdminDubai, "branch-abudhabi"), false);
  assert.equal(canAccessBranchRecord(inspectorAbuDhabi, "branch-dubai"), false);
  assert.equal(canAccessBranchRecord(branchAdminDubai, null), false);

  // Write branch resolution
  const autoAssign = resolveBranchIdForWrite(branchAdminDubai, null);
  assert.ok("branchId" in autoAssign);
  assert.equal(autoAssign.branchId, "branch-dubai");

  const crossWrite = resolveBranchIdForWrite(branchAdminDubai, "branch-abudhabi");
  assert.ok("error" in crossWrite);
  assert.equal(crossWrite.error.status, 403);

  // Unassigned branch user fails closed
  const noBranch = resolveBranchIdForWrite({ allBranchesAccess: false, allowedBranchIds: [], defaultBranchId: null }, null);
  assert.ok("error" in noBranch);
  assert.equal(noBranch.error.status, 403);

  // Company-wide GM / ADMIN / SYSTEM_ADMIN can access all branches
  const gmCtx = { allBranchesAccess: true, allowedBranchIds: [], defaultBranchId: "branch-hq" };
  assert.equal(canAccessBranchRecord(gmCtx, "branch-abudhabi"), true);
  assert.equal(canAccessBranchRecord(gmCtx, null), true);
});

test("Tenant isolation, session token hashing, and CSRF protection work as expected", () => {
  const h1 = hashToken("raw-session-token-1");
  const h2 = hashToken("raw-session-token-1");
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);

  assert.equal(slugifyCompanyName("STARFAB Technical Services LLC"), "starfab-technical-services-llc");

  const crossOriginReq = new Request("http://localhost:3000/api/v1/crm", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "https://evil.example.com",
    },
  });
  const blocked = verifySameOrigin(crossOriginReq);
  assert.ok(blocked !== null);
  assert.equal(blocked.status, 403);

  const sameOriginReq = new Request("http://localhost:3000/api/v1/crm", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
    },
  });
  assert.equal(verifySameOrigin(sameOriginReq), null);
});

test("New branch-restricted users cannot receive allBranchesAccess = true when branchIds is missing", () => {
  const companyBranches = ["branch-hq", "branch-dubai"];

  // 1. Creating MANAGER without branchIds -> rejected (400)
  const resBranchAdmin = resolveNewMembershipBranchPolicy({
    targetRole: "MANAGER",
    requestedBranchIds: [],
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    companyValidBranchIds: companyBranches,
  });
  assert.equal(resBranchAdmin.ok, false);
  if (!resBranchAdmin.ok) assert.equal(resBranchAdmin.status, 400);

  // 2. Creating SITE_INSPECTOR without branchIds -> rejected (400)
  const resInspector = resolveNewMembershipBranchPolicy({
    targetRole: "SITE_INSPECTOR",
    requestedBranchIds: [],
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    companyValidBranchIds: companyBranches,
  });
  assert.equal(resInspector.ok, false);
  if (!resInspector.ok) assert.equal(resInspector.status, 400);

  // 3. Creating MANAGER with assigned branches -> succeeds with allBranchesAccess = false
  const resManager = resolveNewMembershipBranchPolicy({
    targetRole: "MANAGER",
    requestedBranchIds: ["branch-dubai"],
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    companyValidBranchIds: companyBranches,
  });
  assert.deepEqual(resManager, {
    ok: true,
    allBranchesAccess: false,
    assignedBranchIds: ["branch-dubai"],
  });

  // 4. Attempting to assign a branch from another company -> rejected (403)
  const resCrossCompany = resolveNewMembershipBranchPolicy({
    targetRole: "STAFF",
    requestedBranchIds: ["branch-other-company"],
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    companyValidBranchIds: companyBranches,
  });
  assert.equal(resCrossCompany.ok, false);
  if (!resCrossCompany.ok) assert.equal(resCrossCompany.status, 403);

  // 5. GENERAL_MANAGER and ADMIN retain company-wide access
  const resGM = resolveNewMembershipBranchPolicy({
    targetRole: "GENERAL_MANAGER",
    requestedBranchIds: [],
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    companyValidBranchIds: companyBranches,
  });
  assert.deepEqual(resGM, { ok: true, allBranchesAccess: true, assignedBranchIds: [] });

  const resAdmin = resolveNewMembershipBranchPolicy({
    targetRole: "ADMIN",
    requestedBranchIds: [],
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    companyValidBranchIds: companyBranches,
  });
  assert.deepEqual(resAdmin, { ok: true, allBranchesAccess: true, assignedBranchIds: [] });
});

test("[Unit] Role change policy prevents self-escalation and enforces branch restrictions on downgrades", () => {
  const companyBranches = ["branch-hq", "branch-dubai"];

  // 1. BRANCH_ADMIN attempting to promote themselves to MANAGER -> 403
  const selfPromote = resolveRoleChangePolicy({
    actorUserId: "user-ba",
    actorRole: "BRANCH_ADMIN",
    actorIsSystemAdmin: false,
    actorAllBranchesAccess: false,
    actorAllowedBranchIds: ["branch-dubai"],
    targetUserId: "user-ba",
    targetCurrentRole: "BRANCH_ADMIN",
    targetCurrentAllBranchesAccess: false,
    targetCurrentBranchIds: ["branch-dubai"],
    newRole: "MANAGER",
    companyValidBranchIds: companyBranches,
    defaultBranchId: "branch-hq",
  });
  assert.equal(selfPromote.ok, false);
  if (!selfPromote.ok) assert.equal(selfPromote.status, 403);

  // 2. BRANCH_ADMIN attempting to change their own branch assignments -> 403
  const selfBranches = resolveRoleChangePolicy({
    actorUserId: "user-ba",
    actorRole: "BRANCH_ADMIN",
    actorIsSystemAdmin: false,
    actorAllBranchesAccess: false,
    actorAllowedBranchIds: ["branch-dubai"],
    targetUserId: "user-ba",
    targetCurrentRole: "BRANCH_ADMIN",
    targetCurrentAllBranchesAccess: false,
    targetCurrentBranchIds: ["branch-dubai"],
    newRole: "BRANCH_ADMIN",
    requestedBranchIds: ["branch-dubai", "branch-hq"],
    companyValidBranchIds: companyBranches,
    defaultBranchId: "branch-hq",
  });
  assert.equal(selfBranches.ok, false);
  if (!selfBranches.ok) assert.equal(selfBranches.status, 403);

  // 3. BRANCH_ADMIN modifying another user within their permitted scope -> allowed
  const validScopedEdit = resolveRoleChangePolicy({
    actorUserId: "user-ba",
    actorRole: "BRANCH_ADMIN",
    actorIsSystemAdmin: false,
    actorAllBranchesAccess: false,
    actorAllowedBranchIds: ["branch-dubai"],
    targetUserId: "user-staff-2",
    targetCurrentRole: "STAFF",
    targetCurrentAllBranchesAccess: false,
    targetCurrentBranchIds: ["branch-dubai"],
    newRole: "SITE_INSPECTOR",
    requestedBranchIds: ["branch-dubai"],
    companyValidBranchIds: companyBranches,
    defaultBranchId: "branch-hq",
  });
  assert.deepEqual(validScopedEdit, {
    ok: true,
    allBranchesAccess: false,
    assignedBranchIds: ["branch-dubai"],
    shouldUpdateBranches: true,
  });

  // 4. ADMIN downgraded to MANAGER -> allBranchesAccess false + default HQ assigned
  const adminToBranchAdmin = resolveRoleChangePolicy({
    actorUserId: "user-super",
    actorRole: "ADMIN",
    actorIsSystemAdmin: false,
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    targetUserId: "user-admin-2",
    targetCurrentRole: "ADMIN",
    targetCurrentAllBranchesAccess: true,
    targetCurrentBranchIds: [],
    newRole: "MANAGER",
    companyValidBranchIds: companyBranches,
    defaultBranchId: "branch-hq",
  });
  assert.deepEqual(adminToBranchAdmin, {
    ok: true,
    allBranchesAccess: false,
    assignedBranchIds: ["branch-hq"],
    shouldUpdateBranches: true,
  });

  // 5. ADMIN downgraded to STAFF -> branch restriction enforced (allBranchesAccess = false)
  const adminToStaff = resolveRoleChangePolicy({
    actorUserId: "user-super",
    actorRole: "ADMIN",
    actorIsSystemAdmin: false,
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    targetUserId: "user-admin-2",
    targetCurrentRole: "ADMIN",
    targetCurrentAllBranchesAccess: true,
    targetCurrentBranchIds: [],
    newRole: "STAFF",
    requestedBranchIds: ["branch-dubai"],
    companyValidBranchIds: companyBranches,
    defaultBranchId: "branch-hq",
  });
  assert.deepEqual(adminToStaff, {
    ok: true,
    allBranchesAccess: false,
    assignedBranchIds: ["branch-dubai"],
    shouldUpdateBranches: true,
  });

  // 6. Cross-company branch assignment during role change -> 403
  const crossCompany = resolveRoleChangePolicy({
    actorUserId: "user-super",
    actorRole: "ADMIN",
    actorIsSystemAdmin: false,
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    targetUserId: "user-staff-2",
    targetCurrentRole: "STAFF",
    targetCurrentAllBranchesAccess: false,
    targetCurrentBranchIds: ["branch-dubai"],
    newRole: "MANAGER",
    requestedBranchIds: ["branch-foreign-tenant"],
    companyValidBranchIds: companyBranches,
    defaultBranchId: "branch-hq",
  });
  assert.equal(crossCompany.ok, false);
  if (!crossCompany.ok) assert.equal(crossCompany.status, 403);

  // 7. Unauthorized self-promotion by other restricted roles (e.g. GENERAL_MANAGER -> ADMIN) -> 403
  const gmSelfPromote = resolveRoleChangePolicy({
    actorUserId: "user-gm",
    actorRole: "GENERAL_MANAGER",
    actorIsSystemAdmin: false,
    actorAllBranchesAccess: true,
    actorAllowedBranchIds: [],
    targetUserId: "user-gm",
    targetCurrentRole: "GENERAL_MANAGER",
    targetCurrentAllBranchesAccess: true,
    targetCurrentBranchIds: [],
    newRole: "ADMIN",
    companyValidBranchIds: companyBranches,
    defaultBranchId: "branch-hq",
  });
  assert.equal(gmSelfPromote.ok, false);
  if (!gmSelfPromote.ok) assert.equal(gmSelfPromote.status, 403);
});

test("[API Route Handler] /api/v1/settings enforces CSRF and authentication before DB access", async () => {
  const crossOriginPatch = new Request("http://localhost:3000/api/v1/settings", {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: "https://attacker.example.com",
    },
    body: JSON.stringify({ entity: "user_role", id: "m1", role: "ADMIN" }),
  });
  const csrfRes = await settingsPatch(crossOriginPatch);
  assert.equal(csrfRes.status, 403);

  const unauthPost = new Request("http://localhost:3000/api/v1/settings", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify({ entity: "user", fullName: "Test", email: "t@example.com", password: "Password123!", role: "BRANCH_ADMIN" }),
  });
  const unauthRes = await settingsPost(unauthPost);
  assert.equal(unauthRes.status, 401);
});

test("Lower roles cannot change the company Admin or anyone who outranks them", () => {
  assert.equal(canModifyMember("BRANCH_ADMIN", false, "ADMIN"), true);
  assert.equal(canModifyMember("BRANCH_ADMIN", false, "GENERAL_MANAGER"), true);
  assert.equal(canModifyMember("GENERAL_MANAGER", false, "ADMIN"), false);
  assert.equal(canModifyMember("GENERAL_MANAGER", false, "BRANCH_ADMIN"), false);
  assert.equal(canModifyMember("MANAGER", false, "STAFF"), false);
  assert.equal(canModifyMember("ADMIN", false, "STAFF", true), false);
  assert.equal(canModifyMember("ADMIN", false, "ADMIN"), true);
  assert.equal(canModifyMember("GENERAL_MANAGER", false, "MANAGER"), true);
  assert.equal(canModifyMember("BRANCH_ADMIN", false, "STAFF"), true);

  for (const actorRole of ["GENERAL_MANAGER", "MANAGER"]) {
    const demoteAdmin = resolveRoleChangePolicy({
      actorUserId: "user-actor",
      actorRole,
      actorIsSystemAdmin: false,
      actorAllBranchesAccess: true,
      actorAllowedBranchIds: [],
      targetUserId: "user-admin",
      targetCurrentRole: "ADMIN",
      targetCurrentAllBranchesAccess: true,
      targetCurrentBranchIds: [],
      newRole: "STAFF",
      companyValidBranchIds: ["branch-hq"],
      defaultBranchId: "branch-hq",
    });
    assert.equal(demoteAdmin.ok, false);
    if (!demoteAdmin.ok) assert.equal(demoteAdmin.status, 403);
  }
});

test("Salaries, finance and the audit trail are limited to the roles that need them", () => {
  for (const r of ["ADMIN", "GENERAL_MANAGER", "MANAGER", "BRANCH_ADMIN", "ACCOUNTANT"]) {
    assert.equal(canViewSalaries(r), true, `${r} should see salaries`);
    assert.equal(canViewFinance(r), true, `${r} should see finance`);
    assert.equal(canViewAuditTrail(r), true, `${r} should see the audit trail`);
  }
  for (const r of ["STAFF", "VIEWER", "SITE_INSPECTOR", "SALES", "ENGINEER", "ESTIMATOR"]) {
    assert.equal(canViewSalaries(r), false, `${r} should not see salaries`);
    assert.equal(canViewFinance(r), false, `${r} should not see finance`);
    assert.equal(canViewAuditTrail(r), false, `${r} should not see the audit trail`);
  }
  assert.equal(canViewSalaries("PROJECT_MANAGER"), false);
  assert.equal(canPerform("STAFF", "finance", "create"), false);
  assert.equal(canPerform("STAFF", "workforce", "create"), true);
});
