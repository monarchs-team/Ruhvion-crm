# RUVIAN CRM — STAGE 2 MEMBERSHIP BRANCH-ACCESS SECURITY FIX

**Date:** 2026-12-23  
**Status:** Completed (Code, UI, Tests Verified; No Database Migration Applied)

---

## 1. Issue Fixed

Previously, in `POST /api/v1/settings` (`entity: "user"`), when a company-wide `ADMIN` or `GENERAL_MANAGER` created a new branch-restricted user (`BRANCH_ADMIN`, `SITE_INSPECTOR`, `MANAGER`, `STAFF`, `VIEWER`, etc.) without supplying `branchIds`, the fallback:
```ts
hasCompanyWideBranchAccess(data.role, false, requestedBranchIds.length === 0)
```
automatically set `Membership.allBranchesAccess = true` because `requestedBranchIds.length === 0` was `true`. Additionally, invalid cross-company branch IDs were silently filtered out rather than rejected.

---

## 2. Changes Implemented

### A. Strict Branch-Assignment Policy ([src/lib/permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts))
* Added `isCompanyWideRole(role)` (`SYSTEM_ADMIN`, `ADMIN`, `GENERAL_MANAGER`).
* Added `resolveNewMembershipBranchPolicy(input)`:
  1. Validates every requested `branchId` against `companyValidBranchIds` (rejects foreign/non-existent branch IDs with **`403`**).
  2. If the actor is branch-restricted (`!actorAllBranchesAccess`), requires `requestedBranchIds` to be non-empty and a subset of `actorAllowedBranchIds` (`403` otherwise), and forces `allBranchesAccess = false`.
  3. If `targetRole` is company-wide (`ADMIN`, `GENERAL_MANAGER`, `SYSTEM_ADMIN`), preserves company-wide access (`allBranchesAccess = true`) unless explicitly scoped.
  4. If `targetRole` is branch-restricted (`BRANCH_ADMIN`, `SITE_INSPECTOR`, `MANAGER`, `STAFF`, `VIEWER`, and legacy staff roles) and `branchIds` is empty/missing, **never grants `allBranchesAccess = true`** — rejects with **`400`** (`At least one branch must be assigned for role ...`).

### B. Settings API ([src/app/api/v1/settings/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/settings/route.ts))
* **`POST` (`entity: "user"`):**
  * Validates `branchIds` against active company branches using `resolveNewMembershipBranchPolicy()`.
  * Preserves `existingMembership.allBranchesAccess` when updating an existing membership unless `allBranchesAccess` is explicitly provided.
  * Creates `MembershipBranch` rows for all assigned branches.
* **`PATCH` (`entity: "user_role"`):**
  * Validates that every `branchId` in `body.branchIds` belongs to `ctx.companyId` (`403` if any foreign branch ID is supplied).

### C. Settings UI ([src/app/app/[companySlug]/settings/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/settings/page.tsx))
* Updated the **Add User** button visibility to `canManageWorkspaceUsers(role)` (`ADMIN`, `GENERAL_MANAGER`, `BRANCH_ADMIN`, `SYSTEM_ADMIN`).
* Updated the **Add User** modal role selector to include `BRANCH_ADMIN`, `SITE_INSPECTOR`, `MANAGER`, `GENERAL_MANAGER`, `ADMIN`, `STAFF`, `VIEWER`, and legacy roles.
* Added an **Assigned Branches** checkbox list for branch-restricted roles (pre-selecting the company's default HQ branch when opening the modal).

---

## 3. Existing Membership Compatibility

* No existing `Membership` rows or credentials were modified.
* Existing memberships retain their current `allBranchesAccess` values (`true` by schema default) until explicitly scoped via Settings.

---

## 4. Verification & Regression Tests

Added regression tests in [tests/stage2-rbac-branch.test.ts](file:///c:/Users/harin/Documents/crm-ruhvion/tests/stage2-rbac-branch.test.ts) covering:
1. Creating `BRANCH_ADMIN` without `branchIds` → rejected (`400`).
2. Creating `SITE_INSPECTOR` without `branchIds` → rejected (`400`).
3. Creating `MANAGER` with assigned branches → succeeds with `allBranchesAccess: false` and `assignedBranchIds: ["branch-dubai"]`.
4. Attempting to assign a branch from another company → rejected (`403`).
5. `GENERAL_MANAGER` and `ADMIN` retaining company-wide access (`allBranchesAccess: true`).
6. Existing membership compatibility (`8/8` tests passing).

| Command | Result |
| :--- | :--- |
| `npx prisma validate` | **Passed** |
| `npm run typecheck` | **Passed** (0 errors) |
| `npx tsx --test tests/stage2-rbac-branch.test.ts` | **Passed** (8/8 passed, 0 failed) |
| `npx next build` | **Passed** (28/28 static pages and all API routes compiled) |
