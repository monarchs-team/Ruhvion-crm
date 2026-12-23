# RUVIAN CRM — STAGE 2 FINAL READ-ONLY REVIEW

**Date:** 2026-12-23  
**Mode:** Strict Read-Only Audit (No application/schema/test files edited; no database commands executed)

---

## 1. Verified Findings

### Area 1: `SYSTEM_ADMIN` Separation
* **Platform-Level Exclusivity:** `User.isSystemAdmin` defaults to `false` in [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) and is never accepted in `/api/auth/register` or `/api/v1/settings`.
* **Role Assignment Guard:** `canAssignRole(actorRole, actorIsSystemAdmin, targetRole)` in [src/lib/permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts) strictly rejects assigning `Role.SYSTEM_ADMIN` unless `actorIsSystemAdmin || actorRole === "SYSTEM_ADMIN"`. Ordinary company `ADMIN`, `GENERAL_MANAGER`, and `BRANCH_ADMIN` users receive `403`.
* **Consistency Nuance (`User.isSystemAdmin` vs `Role.SYSTEM_ADMIN`):**
  * `isPlatformAdmin(ctx.role, ctx.isSystemAdmin)` and `hasCompanyWideBranchAccess()` treat either `isSystemAdmin === true` or `role === "SYSTEM_ADMIN"` as platform-level.
  * However, `requireTenant()` in [src/lib/auth.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/auth.ts#L217) only checks `ctx.role !== Role.SYSTEM_ADMIN` (not `ctx.isSystemAdmin`) when `allowedRoles` is passed, and `canPerform()` evaluates `ctx.role` only. If a platform admin (`isSystemAdmin = true`) has a tenant membership with `role = VIEWER`, they get `allBranchesAccess = true` but `VIEWER` module permissions—consistent with least-privilege, though worth documenting.

### Area 2: Membership Creation (`POST /api/v1/settings`, `entity: "user"`)
* **Branch-Restricted Roles Cannot Receive `allBranchesAccess = true` by Omission:** `resolveNewMembershipBranchPolicy()` in [src/lib/permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts) rejects `BRANCH_ADMIN`, `SITE_INSPECTOR`, `MANAGER`, `STAFF`, `VIEWER`, and legacy staff roles with `400` if `branchIds` is missing or empty.
* **Cross-Company Branch Validation:** Every `branchId` is checked against `companyBranches` (`where: { companyId: ctx.companyId, isActive: true }`); foreign or inactive branch IDs are rejected with `403`.
* **Existing Memberships Preserved:** If `existingMembership` is found, `allBranchesAccess` is preserved unless `data.allBranchesAccess` is explicitly supplied by a company-wide admin.

### Area 3: Membership Updates (`PATCH /api/v1/settings`, `entity: "user_role"`)
* **Self-Branch Escalation Blocked:** A `BRANCH_ADMIN` (`!ctx.allBranchesAccess`) cannot set `allBranchesAccess: true` (`nextAllBranches` is forced to `false`) and cannot assign `branchIds` outside `ctx.allowedBranchIds` (`403`).
* **Cross-Company Branch Validation:** `PATCH` checks `validBranches.length !== requestedBranchIds.length` and rejects foreign branch IDs with `403`.
* **Remaining Risks Found in `PATCH` (and `POST` upsert):** See **Section 2** below.

### Area 4: Tests (`tests/stage2-rbac-branch.test.ts`)
* **Helper-Level Unit Tests (8 of 8):** All 8 tests in [tests/stage2-rbac-branch.test.ts](file:///c:/Users/harin/Documents/crm-ruhvion/tests/stage2-rbac-branch.test.ts) are **helper/unit-level tests** exercising `permissions.ts`, `auth.ts` branch/token helpers, `security.ts` CSRF checks, and Prisma client delegate existence.
* **Actual HTTP API Route Tests (0 of 8):** None of the tests invoke the Next.js route handlers (`POST/PATCH /api/v1/settings`, `GET/POST/PATCH/DELETE /api/v1/crm`, `/api/auth/login`, `/api/auth/switch-company`) against a live PostgreSQL database.

### Area 5: Migration Readiness
* **Existing Migration History:** `prisma/migrations/` does **not** exist (`Test-Path prisma\migrations` = `False`). The database was previously synced using `prisma db push`.
* **Non-Destructive Compatibility:** All Stage 2 schema additions (4 `Role` enum values, nullable `branchId`/approval columns, `User.isSystemAdmin = false`, `Membership.allBranchesAccess = true`, and 3 new tables `MembershipBranch`, `ApprovalHistory`, `WorkflowTransitionLog`) are additive and safe to apply without resetting existing data.

---

## 2. Remaining Risks (Security Findings in `settings/route.ts`)

1. **HIGH — `BRANCH_ADMIN` Self-Escalation to `MANAGER`:**
   * `canAssignRole("BRANCH_ADMIN", false, "MANAGER")` returns `true`, and neither `PATCH` (`entity: "user_role"`) nor `POST` (`entity: "user"`) blocks a user from modifying **their own** membership (`targetMembership.userId === ctx.userId`).
   * Because `MANAGER` has `crm:approve = true` (Stage 1 Estimation approval + Quotation approval) while `BRANCH_ADMIN` has `crm:approve = false`, a `BRANCH_ADMIN` can `PATCH` their own membership role to `MANAGER` and gain approval privileges.
   * *Fix required before production:* Block self-role modification (`if (targetMembership.userId === ctx.userId) return 403`) and/or disallow `BRANCH_ADMIN` from assigning `MANAGER` if `MANAGER` is higher-privileged in approvals.
2. **MEDIUM — `PATCH` (`entity: "user_role"`) Bypasses `resolveNewMembershipBranchPolicy()`:**
   * Unlike `POST`, `PATCH` does not call `resolveNewMembershipBranchPolicy()`. An `ADMIN` updating a user from `ADMIN` (`allBranchesAccess = true`) to `BRANCH_ADMIN` without passing `allBranchesAccess: false` and `branchIds` leaves `allBranchesAccess = true` on that `BRANCH_ADMIN`, or passing `branchIds: []` leaves them with 0 branches.
3. **LOW — `SiteInspection.inspectorUserId` Missing Foreign Key & Index:**
   * Scalar `String?` without `@relation` to `User` or index (non-blocking for migration; address in Stage 3).

---

## 3. Missing Tests

1. **End-to-End HTTP API Integration Tests** (with real PostgreSQL & session cookies):
   * `POST /api/v1/settings` (`entity: "user"`) as `ADMIN` and `BRANCH_ADMIN` verifying HTTP `400` / `403` / `201` and DB state in `Membership` + `MembershipBranch`.
   * `PATCH /api/v1/settings` (`entity: "user_role"`) verifying `BRANCH_ADMIN` cannot escalate their own role or another user's `allBranchesAccess`.
   * `GET / POST / PATCH / DELETE /api/v1/crm` and `/api/v1/projects` across two branches (`Branch A` vs `Branch B`) and two companies (`Company 1` vs `Company 2`).
   * `/api/auth/login` and `/api/auth/switch-company` with seeded Star Fab accounts.

---

## 4. Migration Blockers

* **Schema / Database Blockers:** **None.** The Prisma schema is valid and additive; it can be migrated safely (`prisma db push` or baselined `prisma migrate dev`) without data loss or reset.
* **Application Security Blockers (Before Production Rollout of `BRANCH_ADMIN`):**
  * Fix `BRANCH_ADMIN` self-role modification in `PATCH / POST /api/v1/settings` (`targetMembership.userId === ctx.userId`).
  * Route `PATCH` (`entity: "user_role"`) through `resolveNewMembershipBranchPolicy()` when changing roles or branch assignments.

---

## 5. Final Recommendation

* **Database Schema Migration:** **GO** — Safe to apply non-destructively (after taking a `pg_dump` backup and choosing either `prisma db push` or a baselined `prisma migrate` workflow).
* **Stage 2 Application Sign-Off:** **CONDITIONAL GO (Fix 2 `settings/route.ts` `PATCH`/self-escalation guards first)** — Patch the `BRANCH_ADMIN` self-escalation and `PATCH` branch-policy bypass in `src/app/api/v1/settings/route.ts` before onboarding `BRANCH_ADMIN` users or starting Stage 3.
