import { branchesOfMember } from "../src/lib/auth";
import test from "node:test";
import assert from "node:assert/strict";
import { auditInBranch, byProject, chequesInBranch, paymentsInBranch } from "../src/lib/branchScope";
import { mayReadList, panelsOf, refuseOtherPanel } from "../src/lib/crmAccess";
import { ACCESS_CHOICES, approvesBothStages, buildPermissionMap, canApproveBudget, canApprovePayroll, canApproveQuotation, canApproveSchedule, canAssignRole, canEditEmployees, canManageWorkspaceUsers, canOpenPage, canOrderSupplies, canPerform, canPrepareSchedule, canSetOrderLimits, canViewAuditTrail, canViewBank, canViewCosts, canViewPrices, canViewUserList, hasCompanyWideBranchAccess, isCompanyWideRole, needsApprovalReason } from "../src/lib/permissions";
import { hideCosts, hidePrices } from "../src/lib/redact";
import type { TenantContext } from "../src/lib/auth";

const person = (role: string) => ({ role, isSystemAdmin: false, extraAccess: {}, companyId: "c", allBranchesAccess: false, allowedBranchIds: ["b1"] }) as unknown as TenantContext;

test("someone with all branches has no branch limit", () => {
  const all = { companyId: "c", allBranchesAccess: true, allowedBranchIds: [] };
  for (const limit of [byProject, paymentsInBranch, chequesInBranch, auditInBranch]) assert.deepEqual(limit(all), {});
});

test("costs without a project stay visible, costs of another branch do not", () => {
  assert.deepEqual(byProject(person("ACCOUNTANT")), { OR: [{ projectId: null }, { project: { branchId: { in: ["b1"] } } }] });
});

test("a role cannot change or read a CRM part it does not have", () => {
  assert.equal(refuseOtherPanel(person("SITE_INSPECTOR"), "quotation")?.status, 403);
  assert.equal(refuseOtherPanel(person("SITE_INSPECTOR"), "inspection_update"), null);
  assert.equal(mayReadList(panelsOf(person("SITE_INSPECTOR")), "estimations"), false);
  assert.equal(refuseOtherPanel(person("SALES"), "mail_config_save")?.status, 403);
});

test("a Branch Admin has every CRM part", () => {
  const ctx = person("BRANCH_ADMIN");
  for (const change of ["lead", "enquiry", "bor", "estimation", "quotation", "po_receive", "mail_config_save"]) assert.equal(refuseOtherPanel(ctx, change), null);
});

test("project totals are hidden from people without price access", () => {
  const seen = hidePrices({ projectCode: "PRJ-1", contract: 1400, budget: 1000, actual: 70, variance: 930, marginPct: 95, byCategory: { LABOUR: 70 } });
  assert.deepEqual(seen, { projectCode: "PRJ-1", contract: null, budget: null, actual: null, variance: null, marginPct: null, byCategory: null });
});

test("the open access choices keep each role to its own work", () => {
  assert.deepEqual([canViewPrices("SALES"), canViewCosts("SALES")], [true, false]);
  assert.deepEqual([canViewBank("PROJECT_MANAGER"), canOrderSupplies("PROJECT_MANAGER"), canSetOrderLimits("PROJECT_MANAGER")], [false, true, false]);
  assert.deepEqual([canPerform("ESTIMATOR", "projects", "view"), canPerform("ESTIMATOR", "projects", "edit"), canPerform("ESTIMATOR", "crm", "edit")], [true, false, true]);
  assert.deepEqual([canViewBank("ACCOUNTANT"), canOrderSupplies("ACCOUNTANT"), canEditEmployees("ACCOUNTANT")], [true, false, false]);
  assert.deepEqual([canPerform("HR", "workforce", "approve"), canApprovePayroll("HR"), canApprovePayroll("MANAGER")], [true, false, true]);
  assert.equal(canViewPrices("VIEWER"), false);
  for (const role of ["ADMIN", "BRANCH_ADMIN", "GENERAL_MANAGER", "MANAGER"]) {
    for (const may of [canViewCosts, canViewBank, canOrderSupplies, canSetOrderLimits, canEditEmployees, canApprovePayroll, canViewUserList]) assert.equal(may(role), true, `${may.name} ${role}`);
  }
});

test("a page that a role doesn't have is closed, and the shared pages are open to all", () => {
  assert.deepEqual(["crm", "clients", "finance", "projects", "dashboard", "settings"].map((p) => canOpenPage("PROJECT_ENGINEER", p)), [false, false, false, true, true, true]);
  assert.deepEqual(["crm", "clients", "vendors"].map((p) => canOpenPage("SITE_INSPECTOR", p)), [true, false, false]);
});

test("a project without its costs keeps the quoted value", () => {
  assert.deepEqual(hideCosts([{ contract: 1400, budget: 1000, actual: 700, variance: 300, marginPct: 50 }]), [{ contract: 1400, budget: null, actual: null, variance: null, marginPct: null }]);
});

test("each access choice gives back only its own access", () => {
  const asked: Partial<Record<keyof typeof ACCESS_CHOICES, () => boolean>> = {
    salesSeesProjectCosts: () => canViewCosts("SALES") && canPerform("SALES", "reports", "view"),
    projectManagerSeesBank: () => canViewBank("PROJECT_MANAGER") && canSetOrderLimits("PROJECT_MANAGER"),
    estimatorEditsProjects: () => canPerform("ESTIMATOR", "projects", "edit"),
    accountantOrdersAndHires: () => canOrderSupplies("ACCOUNTANT") && canEditEmployees("ACCOUNTANT"),
    hrApprovesPayroll: () => canApprovePayroll("HR"),
    viewerSeesPrices: () => canViewPrices("VIEWER") && canPerform("VIEWER", "reports", "view"),
  };
  const names = Object.keys(asked) as (keyof typeof ACCESS_CHOICES)[];
  for (const on of names) {
    ACCESS_CHOICES[on] = true;
    assert.deepEqual(names.filter((n) => asked[n]!()), [on]);
    ACCESS_CHOICES[on] = false;
  }
});

test("a Branch Admin has the same rights as the Company Admin", () => {
  assert.deepEqual(buildPermissionMap("BRANCH_ADMIN"), buildPermissionMap("ADMIN"));
  for (const may of [canViewCosts, canViewBank, canOrderSupplies, canSetOrderLimits, canEditEmployees, canApprovePayroll, canViewUserList, hasCompanyWideBranchAccess, needsApprovalReason, canPrepareSchedule, canApproveSchedule, canApproveBudget, canApproveQuotation, approvesBothStages, isCompanyWideRole, canViewAuditTrail, canManageWorkspaceUsers]) {
    assert.equal(may("BRANCH_ADMIN"), may("ADMIN"), may.name);
  }
  for (const target of ["ADMIN", "BRANCH_ADMIN", "GENERAL_MANAGER", "HR", "SYSTEM_ADMIN"]) assert.equal(canAssignRole("BRANCH_ADMIN", false, target), canAssignRole("ADMIN", false, target), target);
});

test("the Manager's step stays before the GM's, and the access switches can be turned", () => {
  assert.deepEqual([approvesBothStages("GENERAL_MANAGER"), approvesBothStages("MANAGER"), approvesBothStages("BRANCH_ADMIN"), canApproveQuotation("MANAGER"), canApproveQuotation("GENERAL_MANAGER")], [false, false, true, true, true]);
  Object.assign(ACCESS_CHOICES, { branchAdminIsAdmin: false, gmTakesManagerSteps: true, branchAdminWritesReason: true });
  assert.deepEqual([approvesBothStages("GENERAL_MANAGER"), needsApprovalReason("BRANCH_ADMIN"), hasCompanyWideBranchAccess("BRANCH_ADMIN"), canAssignRole("BRANCH_ADMIN", false, "ADMIN"), canPerform("BRANCH_ADMIN", "crm", "delete")], [true, true, false, false, true]);
  Object.assign(ACCESS_CHOICES, { branchAdminIsAdmin: true, gmTakesManagerSteps: false, branchAdminWritesReason: false });
});

test("a member without a branch works in the company's only branch, and in none when there are more", () => {
  assert.deepEqual([branchesOfMember([], ["a"]), branchesOfMember([], ["a", "b"]), branchesOfMember(["b"], ["a", "b"])], [["a"], [], ["b"]]);
});
