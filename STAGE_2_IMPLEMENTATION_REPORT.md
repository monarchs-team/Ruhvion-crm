# RUVIAN CRM — STAGE 2 IMPLEMENTATION REPORT

**Stage:** Stage 2 — Database Schema, Role-Based Access Control (RBAC), and Branch Architecture  
**Date:** 2026-12-23  
**Status:** Completed (Code, Schema, RBAC, Branch Isolation, Build & Regression Tests Verified; Live DB Migration Pending `.env` / PostgreSQL Connection)

---

## 1. Summary of Changes

### A. Prisma Schema Updates ([prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma))
All changes are **strictly additive and non-destructive** (no models or columns deleted, no existing enum values removed):
1. **Role Enum Expansion:** Added `SYSTEM_ADMIN`, `BRANCH_ADMIN`, `GENERAL_MANAGER`, and `SITE_INSPECTOR` while preserving all legacy roles (`ADMIN`, `MANAGER`, `STAFF`, `SALES`, `ENGINEER`, `ESTIMATOR`, `PROJECT_MANAGER`, `ACCOUNTANT`, `VIEWER`).
2. **Global Platform Admin Flag:** Added `isSystemAdmin Boolean @default(false)` on `User` so Ruvian platform administrators are strictly separated from tenant-level `BRANCH_ADMIN`.
3. **Branch Assignment Architecture:**
   * Added `allBranchesAccess Boolean @default(true)` on `Membership` (defaults to `true` so existing tenant memberships remain backward-compatible without losing access).
   * Added `MembershipBranch` join model (`membershipId`, `branchId`, unique on `[membershipId, branchId]`) for explicit branch-level assignments.
   * Added nullable `branchId String?` + `Branch` relation + `@@index([companyId, branchId])` on `Enquiry`, `SiteInspection`, `Estimation`, `Boq`, `Quotation`, and `Project`.
4. **Approval & Workflow Readiness Fields:**
   * `Enquiry`: `inspectionRequired`, `isFinalized`, `finalizedBy`, `finalizedAt`.
   * `SiteInspection`: `inspectorUserId`.
   * `Estimation`: `managerApprovedBy`, `managerApprovedAt`, `gmApprovedBy`, `gmApprovedAt`, `rejectionReason`.
   * `Quotation`: `approvedBy`, `approvedByRole`, `approvedAt`, `rejectionReason`.
5. **New Audit/Workflow Models:**
   * `ApprovalHistory`: Tracks `entityType`, `entityId`, `revision`, `stage` (`MANAGER` | `GENERAL_MANAGER` | `QUOTATION_APPROVAL`), `decision`, `approverId`, `approverName`, `approverRole`, `comments`, `rejectionReason`, `decidedAt`, scoped by `companyId` and `branchId`.
   * `WorkflowTransitionLog`: Tracks `entityType`, `entityId`, `fromStage`, `toStage`, `changedById`, `changedBy`, `changedAt`, `reason`, `comments`, scoped by `companyId` and `branchId`.

---

### B. Role & Permission Architecture ([src/lib/permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts))
* Implemented distinct `RoleTier` handling for `SYSTEM_ADMIN`, `ADMIN`, `BRANCH_ADMIN`, `GENERAL_MANAGER`, `MANAGER`, `SITE_INSPECTOR`, `STAFF` (including legacy `SALES`, `ENGINEER`, `ESTIMATOR`, `PROJECT_MANAGER`, `ACCOUNTANT`), and `VIEWER`.
* Added explicit authorization helpers:
  * `isPlatformAdmin(role, isSystemAdmin)` — `SYSTEM_ADMIN` only, never `BRANCH_ADMIN`.
  * `hasCompanyWideBranchAccess(role, isSystemAdmin, allBranchesAccess)` — `SYSTEM_ADMIN`, `ADMIN`, and `GENERAL_MANAGER` have company-wide access; `BRANCH_ADMIN`, `MANAGER`, `SITE_INSPECTOR`, `STAFF`, and `VIEWER` are branch-scoped unless `allBranchesAccess` is true.
  * `canManageWorkspaceUsers(role, isSystemAdmin)` — `SYSTEM_ADMIN`, `ADMIN`, `GENERAL_MANAGER`, `BRANCH_ADMIN`.
  * `canAssignRole(actorRole, actorIsSystemAdmin, targetRole)` — prevents `BRANCH_ADMIN` from assigning `SYSTEM_ADMIN`, `ADMIN`, or `GENERAL_MANAGER`; only `SYSTEM_ADMIN` can assign `SYSTEM_ADMIN`.
  * `canApproveEstimationStage(role, stage, isSystemAdmin)` — separates `MANAGER` (Stage 1) and `GENERAL_MANAGER` (Stage 2).
  * `canApproveQuotation(role, isSystemAdmin)` — permits `MANAGER`, `GENERAL_MANAGER`, `ADMIN`, `SYSTEM_ADMIN`.

---

### C. Branch-Level Access & API Enforcement
1. **Tenant & Branch Context ([src/lib/auth.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/auth.ts)):**
   * Extended `TenantContext` with `isSystemAdmin`, `allBranchesAccess`, `allowedBranchIds`, and `defaultBranchId`.
   * Added `canAccessBranchRecord()`, `getBranchFilter()`, and `resolveBranchIdForWrite()` (fail-closed `403` when a branch-restricted user has no assigned branches or accesses an unauthorized branch).
2. **Auth Me Endpoint ([src/app/api/auth/me/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/auth/me/route.ts)):**
   * Exposes `isSystemAdmin`, `allBranchesAccess`, `allowedBranchIds`, and `defaultBranchId`.
3. **Settings API ([src/app/api/v1/settings/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/settings/route.ts)) & UI ([src/app/app/[companySlug]/settings/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/settings/page.tsx)):**
   * Enforces `canManageWorkspaceUsers` and `canAssignRole` on user creation and role updates.
   * Supports `branchIds` and `allBranchesAccess` assignment via `MembershipBranch`, preventing `BRANCH_ADMIN` from modifying users outside their permitted branches.
   * Enforces `canAccessBranchRecord` when editing branches.
   * Added Stage 2 roles to the Settings role dropdown without redesigning the UI.
4. **CRM API ([src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts)):**
   * Enforces `getBranchFilter()` on `GET` for enquiries, inspections, estimations, BOQs, and quotations.
   * Enforces `resolveBranchIdForWrite()` on `POST` and `canAccessBranchRecord()` on `PATCH` and `DELETE`.
   * Restricts `SITE_INSPECTOR` to inspection and follow-up activity mutations only (`403` on estimations, BOQs, quotations, or project conversions).
   * Enforces `canApproveEstimationStage()` and `canApproveQuotation()` and writes records to `ApprovalHistory` and `WorkflowTransitionLog`.

---

### D. Safe Database Migration Plan
Because `.env` and a live PostgreSQL server are not configured in this workspace environment, **no destructive or live DB migration was executed**. When deploying to an environment with PostgreSQL running:
1. Ensure `.env` has `DATABASE_URL` configured (never use `--force-reset` or `migrate reset`).
2. Run a non-destructive additive migration:
   ```bash
   npx prisma migrate dev --name stage2_rbac_branch_history
   ```
   *(Or `npx prisma db push` if continuing without migration history; all new columns are nullable or have defaults, so existing tenant data and credentials are 100% preserved.)*
3. Existing `Membership` rows automatically receive `allBranchesAccess = true` via the schema default, preserving backward compatibility for all existing users.
4. Optionally backfill `branchId` on legacy `Enquiry` / `Quotation` / `Estimation` records to each company's default `HQ` branch.

---

## 2. Verification & Test Results

| Check | Command | Result |
| :--- | :--- | :--- |
| Prisma Schema Validation | `npx prisma validate` | **Passed** |
| Prisma Client Generation | `npx prisma generate` | **Passed** (`v6.19.3`) |
| TypeScript Typecheck | `npm run typecheck` (`tsc --noEmit`) | **Passed** (0 errors) |
| Stage 2 Regression Tests | `npx tsx --test tests/stage2-rbac-branch.test.ts` | **Passed** (6/6 tests passed, 0 failed) |
| Production Build | `npx next build` | **Passed** (28/28 static pages + all API routes compiled) |

### Automated Regression Test Coverage ([tests/stage2-rbac-branch.test.ts](file:///c:/Users/harin/Documents/crm-ruhvion/tests/stage2-rbac-branch.test.ts))
* Role enum completeness and legacy role preservation.
* Prisma client delegates for `ApprovalHistory`, `WorkflowTransitionLog`, and `MembershipBranch`.
* Strict separation between `SYSTEM_ADMIN` and `BRANCH_ADMIN` (role assignment & branch scope).
* Module permissions for `SITE_INSPECTOR`, `MANAGER`, `GENERAL_MANAGER`, `STAFF`, `VIEWER`, and legacy roles.
* Branch-level isolation (`getBranchFilter`, `canAccessBranchRecord`, `resolveBranchIdForWrite`, fail-closed `403` when unassigned or cross-branch).
* CSRF same-origin protection (`verifySameOrigin`).

---

## 3. What Remains Pending (For Stage 3+)
1. **Live PostgreSQL Migration:** Run `prisma migrate dev` / `db push` once `.env` and PostgreSQL are connected, and run live end-to-end HTTP integration tests against `/api/auth/login`, `/api/v1/crm`, and `/api/v1/settings`.
2. **Stage 3 (Enquiry, Clarification, Finalization & Inspection):** Email-to-enquiry ingestion, clarification thread, enquiry finalization edit-locks, inspection media/voice/measurements, and client scope confirmation.
3. **Stage 4 (BOQ, Estimation & Sequential Approvals):** Line-item BOQ/Estimation editors, immutable revisions, and full sequential `MANAGER` → `GENERAL_MANAGER` approval UI/workflow.
4. **Stage 5 (Quotation, PDF, Delivery & Ageing):** Quotation line-items, PDF generation, email dispatch, and workflow ageing tracking.
