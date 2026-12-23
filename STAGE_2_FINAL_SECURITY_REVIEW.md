# RUVIAN CRM — STAGE 2 FINAL SECURITY REVIEW & MIGRATION PREPARATION

**Date:** 2026-12-23  
**Scope:** Final Stage 2 Security Audit, Branch Isolation Review, RBAC Verification, Migration SQL Preparation, and Regression Testing  
**Database Status:** No live database migration was applied; no data was modified or reset.

---

## 1. Branch Isolation Findings (`src/app/api/v1/*`)

Every route under `src/app/api/v1/` was audited across `GET`, `POST`, `PATCH`, and `DELETE`.

### Findings & Remediation Applied During Review
During the audit, several cross-branch gaps were identified and **patched immediately**:
1. **CRM (`src/app/api/v1/crm/route.ts`):**
   * `GET`: Enforces `getBranchFilter(ctx, requestedBranchId)` on `Enquiry`, `SiteInspection`, `Estimation`, `Boq`, and `Quotation`, and filters `branches` to `ctx.allowedBranchIds` for branch-restricted users.
   * `POST`: Enforces `resolveBranchIdForWrite()` on `enquiry`, `boq`, `quotation`, and `canAccessBranchRecord()` on `inspection`, `estimation`, and `convert_quote_to_project` (inheriting `quote.branchId` onto the created `Project`).
   * `PATCH` & `DELETE`: **Patched** `estimation`, `boq`, `boq_status`, `quotation` (`PATCH`) and `inspection`, `estimation`, `boq`, `quotation` (`DELETE`) to verify `canAccessBranchRecord(ctx, existing.branchId)` before mutating/deleting.
   * *Note on `Client` & `Activity`:* `Client` is a company-wide master (`branchId` not on `Client`), and `Activity` is linked to `Client`/`Enquiry` at the company level.
2. **Projects (`src/app/api/v1/projects/route.ts`):**
   * **Patched** `GET` (`getBranchFilter`), `POST` (`resolveBranchIdForWrite`), `PATCH` (`canAccessBranchRecord`), and `DELETE` (`canAccessBranchRecord`) for `Project` records.
   * *Phase 2 Note:* Child entities (`WorkOrder`, `Drawing`, `Task`) are currently company-scoped; in Phase 2 they should inherit/validate `project.branchId`.
3. **Settings (`src/app/api/v1/settings/route.ts`):**
   * **Patched** `GET` to filter `branches` to `ctx.allowedBranchIds` when `!ctx.allBranchesAccess`.
   * **Patched** `POST` (`entity: "branch"`) to require `ctx.allBranchesAccess` so a `BRANCH_ADMIN` cannot create arbitrary branches outside their scope.
   * **Patched** `DELETE` (`entity: "branch"` and `"user"`) to enforce `canAccessBranchRecord` and `canManageWorkspaceUsers` + branch-membership checks.
4. **Dashboard (`src/app/api/v1/dashboard/route.ts`) & Reports (`src/app/api/v1/reports/route.ts`):**
   * **Patched** both `GET` handlers to apply `getBranchFilter()` on `Enquiry`, `Estimation`, `Quotation`, and `Project`, and added `{ module: "reports", action: "view" }` / `{ module: "dashboard", action: "view" }` permission checks.
5. **Phase 2 Modules (`finance/route.ts`, `procurement/route.ts`, `workforce/route.ts`):**
   * `Invoice`, `Payment`, `Cheque`, `Expense`, `FinancialAccount`, `Vendor`, `InventoryItem`, `PurchaseOrder`, `PurchaseBill`, `Employee`, `Attendance`, `LeaveRequest`, `PayrollRun`, and `Vehicle` do not yet have `branchId` columns (Phase 2 scope) and remain `companyId`-isolated.

---

## 2. Role Permission Findings

All 7 required roles were verified across [src/lib/permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts), [PermissionsContext.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/components/app/PermissionsContext.tsx), and backend routes:

| Role | Scope & Branch Access | Frontend (`canPerform`) | Backend Enforcement |
| :--- | :--- | :--- | :--- |
| **`SYSTEM_ADMIN`** | Ruvian platform-level admin (`User.isSystemAdmin` / `Role.SYSTEM_ADMIN`); company-wide | Full access | Only `SYSTEM_ADMIN` can assign `SYSTEM_ADMIN`. Strictly separated from `BRANCH_ADMIN`. |
| **`BRANCH_ADMIN`** | Tenant-level, branch-restricted (`allBranchesAccess = false` unless overridden) | Create/edit ops + Settings user management; no `crm:approve` | Cannot assign `SYSTEM_ADMIN`, `ADMIN`, or `GENERAL_MANAGER`; cannot manage users or records outside `allowedBranchIds`; cannot approve estimations/quotations. |
| **`SITE_INSPECTOR`** | Branch-restricted | `crm` view/create/edit; no approve/delete/settings | Restricted in `crm/route.ts` to `inspection` and `activity` mutations only (`403` on estimations, BOQs, quotations, or conversions). |
| **`MANAGER`** | Branch-restricted (or company-wide if `allBranchesAccess = true`) | Edit + approve ops | Permitted Stage 1 estimation approval (`MANAGER`) and quotation approval. Blocked from Stage 2 (`GENERAL_MANAGER`) estimation approval. |
| **`GENERAL_MANAGER`** | Company-wide (`hasCompanyWideBranchAccess = true`) | Edit + approve ops | Permitted Stage 2 estimation approval (`GENERAL_MANAGER`) and quotation approval. Blocked from Stage 1 (`MANAGER`) estimation approval. |
| **`STAFF`** | Branch-restricted (or `allBranchesAccess` for legacy) | Create/edit ops; no approve/delete/settings | Blocked from `approve`, `delete`, and `settings` mutations (`403`). |
| **`VIEWER`** | Branch-restricted (or `allBranchesAccess` for legacy) | Read-only + export | Blocked from all `POST`, `PATCH`, and `DELETE` mutations (`403`). |

---

## 3. Existing User Compatibility Findings

* **Legacy Roles Preserved:** `ADMIN`, `MANAGER`, `STAFF`, `SALES`, `ENGINEER`, `ESTIMATOR`, `PROJECT_MANAGER`, `ACCOUNTANT`, and `VIEWER` remain in `Role` and resolve cleanly in `getPermissionsForRole()`. Existing login (`/api/auth/login`) and company switching (`/api/auth/switch-company`) are unaffected.
* **Safety of `Membership.allBranchesAccess = true`:**
  * Setting `@default(true)` on `Membership.allBranchesAccess` is **safe and necessary as a temporary backward-compatibility measure**. Without it, existing seeded/production users (who have no `MembershipBranch` rows yet) would fail closed (`allowedBranchIds = []`) and be locked out of all records immediately after migration.
  * **Recommended Controlled Migration Policy:**
    1. Deploy Stage 2 with `allBranchesAccess = true` default for existing memberships.
    2. Backfill `branchId` on legacy `Enquiry`, `SiteInspection`, `Estimation`, `Boq`, `Quotation`, and `Project` records to each company's default `HQ` branch.
    3. Explicitly assign `MembershipBranch` rows and set `allBranchesAccess = false` for `BRANCH_ADMIN`, `SITE_INSPECTOR`, `MANAGER`, and `STAFF` accounts via Settings when onboarding branches.

---

## 4. Approval History Security Findings

* **Server-Side-Only Writes:** `ApprovalHistory` and `WorkflowTransitionLog` have no direct `POST`/`PATCH`/`DELETE` endpoints. Clients cannot inject `approverId`, `approverName`, `approverRole`, or arbitrary `ApprovalHistory` rows.
* **Impersonation Prevention:** Approver identity (`ctx.userId`, `ctx.userName`, `ctx.role`) and revision (`existing.version` / `existing.revision`) are derived strictly from the verified session and database record.
* **Security Fix Applied:** In `crm/route.ts` (`quotation_status`), `needsApprove` previously only triggered when `body.approvalStatus === "APPROVED"`, which could have allowed a `STAFF` user with `crm:edit` to submit `approvalStatus: "REJECTED"` and write an `ApprovalHistory` entry. This was tightened so **any** `approvalStatus` change requires `crm:approve` and `canApproveQuotation(ctx.role, ctx.isSystemAdmin)`.

---

## 5. Database Migration Plan (Review SQL — Not Applied)

### Summary of Schema Changes
* **Enum `Role`:** Add `SYSTEM_ADMIN`, `BRANCH_ADMIN`, `GENERAL_MANAGER`, `SITE_INSPECTOR`.
* **New Columns (all nullable or defaulted — zero data loss):**
  * `User.isSystemAdmin` (`BOOLEAN NOT NULL DEFAULT false`)
  * `Membership.allBranchesAccess` (`BOOLEAN NOT NULL DEFAULT true`)
  * `Enquiry`: `branchId` (nullable), `inspectionRequired` (`BOOLEAN NOT NULL DEFAULT true`), `isFinalized` (`BOOLEAN NOT NULL DEFAULT false`), `finalizedBy` (nullable), `finalizedAt` (nullable)
  * `SiteInspection`: `branchId` (nullable), `inspectorUserId` (nullable)
  * `Estimation`: `branchId` (nullable), `managerApprovedBy` (nullable), `managerApprovedAt` (nullable), `gmApprovedBy` (nullable), `gmApprovedAt` (nullable), `rejectionReason` (nullable)
  * `Boq`: `branchId` (nullable)
  * `Quotation`: `branchId` (nullable), `approvedBy` (nullable), `approvedByRole` (`Role` nullable), `approvedAt` (nullable), `rejectionReason` (nullable)
  * `Project`: `branchId` (nullable)
* **New Tables:** `MembershipBranch`, `ApprovalHistory`, `WorkflowTransitionLog` with foreign keys to `Company`, `Branch` (`ON DELETE SET NULL` / `CASCADE`), `Membership` (`CASCADE`), and `User` (`SET NULL`), plus composite indexes on `(companyId, branchId)`, `(companyId, entityType, entityId)`, and `(companyId, decidedAt)` / `(companyId, changedAt)`.

### Incremental PostgreSQL Migration SQL (For Review)
```sql
-- 1. Extend Role enum safely (run outside a transaction block if PG < 12, or via Prisma migrate)
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'SYSTEM_ADMIN';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'BRANCH_ADMIN';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'GENERAL_MANAGER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'SITE_INSPECTOR';

-- 2. Extend User and Membership
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isSystemAdmin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Membership" ADD COLUMN IF NOT EXISTS "allBranchesAccess" BOOLEAN NOT NULL DEFAULT true;

-- 3. Create MembershipBranch
CREATE TABLE IF NOT EXISTS "MembershipBranch" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MembershipBranch_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MembershipBranch_membershipId_branchId_key" ON "MembershipBranch"("membershipId", "branchId");
CREATE INDEX IF NOT EXISTS "MembershipBranch_membershipId_idx" ON "MembershipBranch"("membershipId");
CREATE INDEX IF NOT EXISTS "MembershipBranch_branchId_idx" ON "MembershipBranch"("branchId");
ALTER TABLE "MembershipBranch" ADD CONSTRAINT "MembershipBranch_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MembershipBranch" ADD CONSTRAINT "MembershipBranch_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. Extend Phase 1 & Project tables
ALTER TABLE "Enquiry"
  ADD COLUMN IF NOT EXISTS "branchId" TEXT,
  ADD COLUMN IF NOT EXISTS "inspectionRequired" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "isFinalized" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "finalizedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "finalizedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "Enquiry_companyId_branchId_idx" ON "Enquiry"("companyId", "branchId");
ALTER TABLE "Enquiry" ADD CONSTRAINT "Enquiry_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SiteInspection"
  ADD COLUMN IF NOT EXISTS "branchId" TEXT,
  ADD COLUMN IF NOT EXISTS "inspectorUserId" TEXT;
CREATE INDEX IF NOT EXISTS "SiteInspection_companyId_branchId_idx" ON "SiteInspection"("companyId", "branchId");
ALTER TABLE "SiteInspection" ADD CONSTRAINT "SiteInspection_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Estimation"
  ADD COLUMN IF NOT EXISTS "branchId" TEXT,
  ADD COLUMN IF NOT EXISTS "managerApprovedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "managerApprovedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "gmApprovedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "gmApprovedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT;
CREATE INDEX IF NOT EXISTS "Estimation_companyId_branchId_idx" ON "Estimation"("companyId", "branchId");
ALTER TABLE "Estimation" ADD CONSTRAINT "Estimation_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Boq" ADD COLUMN IF NOT EXISTS "branchId" TEXT;
CREATE INDEX IF NOT EXISTS "Boq_companyId_branchId_idx" ON "Boq"("companyId", "branchId");
ALTER TABLE "Boq" ADD CONSTRAINT "Boq_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Quotation"
  ADD COLUMN IF NOT EXISTS "branchId" TEXT,
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "approvedByRole" "Role",
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT;
CREATE INDEX IF NOT EXISTS "Quotation_companyId_branchId_idx" ON "Quotation"("companyId", "branchId");
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "branchId" TEXT;
CREATE INDEX IF NOT EXISTS "Project_companyId_branchId_idx" ON "Project"("companyId", "branchId");
ALTER TABLE "Project" ADD CONSTRAINT "Project_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. Create ApprovalHistory and WorkflowTransitionLog
CREATE TABLE IF NOT EXISTS "ApprovalHistory" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "stage" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "approverId" TEXT,
    "approverName" TEXT NOT NULL,
    "approverRole" "Role" NOT NULL,
    "comments" TEXT,
    "rejectionReason" TEXT,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApprovalHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ApprovalHistory_companyId_entityType_entityId_idx" ON "ApprovalHistory"("companyId", "entityType", "entityId");
CREATE INDEX IF NOT EXISTS "ApprovalHistory_companyId_decidedAt_idx" ON "ApprovalHistory"("companyId", "decidedAt");
ALTER TABLE "ApprovalHistory" ADD CONSTRAINT "ApprovalHistory_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApprovalHistory" ADD CONSTRAINT "ApprovalHistory_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ApprovalHistory" ADD CONSTRAINT "ApprovalHistory_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "WorkflowTransitionLog" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "fromStage" TEXT,
    "toStage" TEXT NOT NULL,
    "changedById" TEXT,
    "changedBy" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,
    "comments" TEXT,
    CONSTRAINT "WorkflowTransitionLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "WorkflowTransitionLog_companyId_entityType_entityId_idx" ON "WorkflowTransitionLog"("companyId", "entityType", "entityId");
CREATE INDEX IF NOT EXISTS "WorkflowTransitionLog_companyId_changedAt_idx" ON "WorkflowTransitionLog"("companyId", "changedAt");
ALTER TABLE "WorkflowTransitionLog" ADD CONSTRAINT "WorkflowTransitionLog_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkflowTransitionLog" ADD CONSTRAINT "WorkflowTransitionLog_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkflowTransitionLog" ADD CONSTRAINT "WorkflowTransitionLog_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

---

## 6. Migration Risks

1. **Legacy `branchId = NULL` Visibility:** Because `canAccessBranchRecord()` fails closed when `recordBranchId` is `null` for branch-restricted users, existing records with `branchId = NULL` will be hidden from newly branch-restricted users until backfilled to each company's default `HQ` branch.
   * *Mitigation:* Run a post-migration `UPDATE` setting `branchId` to the company's default `isDefault = true` branch for legacy rows.
2. **PostgreSQL Enum Transaction Rule:** `ALTER TYPE "Role" ADD VALUE` cannot be used in the same transaction as rows referencing the new enum value in some PostgreSQL setups. Prisma handles this automatically in separate migration statements.

---

## 7. Tests Passed and Failed

| Check | Result | Details |
| :--- | :--- | :--- |
| `npx prisma validate` | **Passed** | Schema valid |
| `npm run typecheck` (`tsc --noEmit`) | **Passed** | 0 TypeScript errors |
| `npx tsx --test tests/stage2-rbac-branch.test.ts` | **Passed** | **7/7 passed, 0 failed** (Role enum, Prisma delegates, `SYSTEM_ADMIN` vs `BRANCH_ADMIN`, all 7 roles, legacy compatibility, cross-branch isolation, tenant/CSRF checks) |
| `npx next build` | **Passed** | 28/28 static pages and all API routes compiled |
| Live DB / HTTP Integration | **Not Run** | No `.env` / PostgreSQL server running in this environment |

---

## 8. Final Verdict: Is Stage 2 Safe to Migrate?

**YES — Stage 2 is safe to migrate** using a non-destructive additive migration (`npx prisma migrate dev` or `npx prisma db push`), followed by a controlled `branchId` backfill to each company's default `HQ` branch before restricting `allBranchesAccess = false` on branch-level users.
