# RUVIAN CRM — STAGE 2 MIGRATION-READINESS VERIFICATION

**Date:** 2026-12-23  
**Scope:** Final pre-migration verification of `prisma/schema.prisma`, `prisma migrate diff` SQL, membership defaults, `SYSTEM_ADMIN` separation, and backup/migration procedure.  
**Database Status:** No live database was modified, reset, or migrated during this verification.

---

## 1. Schema-to-SQL Comparison & Relation Verification (Task 1 & Task 2)

An exact incremental schema diff was generated offline using:
```bash
npx prisma migrate diff --from-schema-datamodel <HEAD:prisma/schema.prisma> --to-schema-datamodel prisma/schema.prisma --script
```

### Prisma Relation & Foreign Key Audit

| Field / Model | Schema Type & Relation | FK / Index Status | Assessment |
| :--- | :--- | :--- | :--- |
| **`Enquiry.finalizedBy`** | `String?` (no `@relation`) | No FK | Matches existing `loggedByName` pattern (audit display name). Normalized user ID tracking is in `WorkflowTransitionLog.changedById`. |
| **`SiteInspection.inspectorUserId`** | `String?` (no `@relation`) | **Missing FK to `User` & missing index** | Identified as a minor gap: `inspectorUserId` is stored as a scalar `String?` without a foreign key to `User(id)` or an index. Safe to migrate now; recommended to add `@relation` + `@@index([companyId, inspectorUserId])` in Stage 3 when Inspector assignment UI is built. |
| **`Estimation.managerApprovedBy`** | `String?` (no `@relation`) | No FK | Display-name snapshot matching legacy `Estimation.approvedBy`. Normalized `User` FK is enforced in `ApprovalHistory.approverId`. |
| **`Estimation.gmApprovedBy`** | `String?` (no `@relation`) | No FK | Display-name snapshot. Normalized `User` FK is enforced in `ApprovalHistory.approverId`. |
| **`Quotation.approvedBy`** | `String?` + `approvedByRole Role?` | No FK | Display-name + role snapshot. Normalized `User` FK is enforced in `ApprovalHistory.approverId`. |
| **`MembershipBranch`** | Join table (`membershipId`, `branchId`) | FKs to `Membership` (`CASCADE`) & `Branch` (`CASCADE`); unique `[membershipId, branchId]`; indexes on `membershipId`, `branchId` | **Complete and verified.** |
| **`ApprovalHistory`** | `companyId`, `branchId?`, `approverId?` | FKs to `Company` (`CASCADE`), `Branch` (`SET NULL`), `User` (`SET NULL`); indexes `[companyId, entityType, entityId]` & `[companyId, decidedAt]` | **Complete and verified.** (`entityId` is intentionally polymorphic across `ESTIMATION | QUOTATION | ENQUIRY`.) |
| **`WorkflowTransitionLog`** | `companyId`, `branchId?`, `changedById?` | FKs to `Company` (`CASCADE`), `Branch` (`SET NULL`), `User` (`SET NULL`); indexes `[companyId, entityType, entityId]` & `[companyId, changedAt]` | **Complete and verified.** |

### Comparison: `prisma migrate diff` vs. Manual SQL in `STAGE_2_FINAL_SECURITY_REVIEW.md`
1. **Enum Ordering (`ALTER TYPE "Role" ADD VALUE`):**
   * `prisma migrate diff` emits `ALTER TYPE "Role" ADD VALUE 'SYSTEM_ADMIN';` (without `IF NOT EXISTS`). Prisma itself adds a header warning that on PostgreSQL 11 and earlier, multiple `ADD VALUE` statements cannot run in a single transaction. On PostgreSQL 12+ (this project targets PG 18 in `start-ruvian.ps1`), `ALTER TYPE ... ADD VALUE` works in a transaction as long as the new values are not referenced in the *same* transaction before commit.
   * Manual SQL used `IF NOT EXISTS` (idempotent for manual runs, whereas Prisma's `migrate deploy` tracks migration history in `_prisma_migrations`).
2. **Missing/Duplicate Constraints:**
   * All `CREATE TABLE`, `ALTER TABLE`, `CREATE INDEX`, `CREATE UNIQUE INDEX`, and `ADD CONSTRAINT ... FOREIGN KEY` statements match 1:1 between `prisma migrate diff` and the schema.
   * **Duplicate Constraint Risk:** Running the manual SQL *and* then running `prisma migrate dev` would fail with "relation/constraint already exists". **Use only one path:** `prisma migrate dev` / `prisma migrate deploy` (recommended) OR `prisma db push`.
3. **Data-Loss Risks:**
   * **Zero data-loss risk:** Every new column is nullable (`branchId`, `finalizedBy`, `managerApprovedBy`, etc.) or has a safe non-null default (`isSystemAdmin = false`, `allBranchesAccess = true`, `inspectionRequired = true`, `isFinalized = false`). No tables, columns, or enum values are dropped.

---

## 2. Membership Defaults & New-User Findings (Task 3)

Inspected across `/api/auth/register`, `/api/v1/settings`, `/api/auth/login`, `/api/auth/switch-company`, and `src/lib/auth.ts`:

1. **Company Registration (`/api/auth/register`):**
   * Creates `Membership` with `role: Role.ADMIN` and `allBranchesAccess` defaulting to `true` — appropriate for the founding company administrator.
2. **Company Switching (`/api/auth/switch-company`):**
   * Validates `Membership` (`isActive: true`) for the target `companySlug`, deletes the old `Session`, and issues a new `Session` for the target company. `getTenantContext()` recomputes `allBranchesAccess` and `allowedBranchIds` from the target company's `Membership` + `MembershipBranch` rows.
3. **Critical Finding in User Creation (`/api/v1/settings` `POST entity: "user"`):**
   * In [settings/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/settings/route.ts#L107-L110):
     ```ts
     const allBranchesAccess =
       data.allBranchesAccess !== undefined
         ? (ctx.allBranchesAccess ? data.allBranchesAccess : false)
         : hasCompanyWideBranchAccess(data.role, false, requestedBranchIds.length === 0);
     ```
   * **Risk Identified:** If a company-wide `ADMIN` or `GENERAL_MANAGER` creates a new `BRANCH_ADMIN`, `SITE_INSPECTOR`, `MANAGER`, or `STAFF` user **without** passing `branchIds` (for example, from the current Settings UI modal which does not yet include a branch multi-select), `requestedBranchIds.length === 0` evaluates to `true`, causing `hasCompanyWideBranchAccess()` to return **`true`**!
   * **Recommended Strategy:**
     * **Existing Users (Backward Compatibility):** Keep `Membership.allBranchesAccess = true` as the schema/migration default for existing rows so no existing user is locked out on deployment.
     * **New Users (Restrictive Policy):** In Stage 3 (or before onboarding branch-restricted users in production), update `settings/route.ts` so that for `BRANCH_ADMIN`, `SITE_INSPECTOR`, `MANAGER`, `STAFF`, and `VIEWER`, `allBranchesAccess` defaults to `false` on new user creation and requires explicit `branchIds` (defaulting to `defaultBranchId` or rejecting if none provided).

---

## 3. System Admin Separation Findings (Task 4)

Inspected all occurrences of `Role.SYSTEM_ADMIN`, `User.isSystemAdmin`, and `Role.BRANCH_ADMIN`:
* **Platform vs. Tenant Separation:**
  * `User.isSystemAdmin` defaults to `false` and is never settable via `/api/auth/register` or `/api/v1/settings`.
  * `canAssignRole(actorRole, actorIsSystemAdmin, targetRole)` in [permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts#L124-L141) strictly blocks `ADMIN`, `GENERAL_MANAGER`, and `BRANCH_ADMIN` from assigning `Role.SYSTEM_ADMIN` (`403`).
  * `BRANCH_ADMIN` is additionally blocked from assigning `ADMIN` or `GENERAL_MANAGER`, cannot create new company branches (`POST entity: "branch"` requires `ctx.allBranchesAccess`), and cannot view/modify users outside their assigned `allowedBranchIds`.
* **Conclusion:** Platform-level privileges (`SYSTEM_ADMIN` / `isSystemAdmin`) **cannot** be obtained through tenant registration, membership creation, or role assignment.

---

## 4. Migration Risks

1. **Unassigned `branchId = NULL` on Legacy Records:** Branch-restricted users (`allBranchesAccess = false`) fail closed on `branchId = NULL`. Legacy records must be backfilled to each company's `HQ` branch before restricting users.
2. **New Branch-Restricted Users Created Without `branchIds`:** As noted in Section 2, until the Settings UI passes `branchIds`, an `ADMIN` creating a `BRANCH_ADMIN` via UI without `branchIds` will grant `allBranchesAccess = true`.
3. **Missing FK on `SiteInspection.inspectorUserId`:** Scalar `String?` only; no DB referential integrity yet (non-blocking for migration).

---

## 5. Recommended Migration & Backup Procedure (Task 5 — Do Not Execute Yet)

### 1. Check PostgreSQL Connection
```powershell
# Verify .env has DATABASE_URL set, then test connection:
npx prisma db execute --stdin <<< "SELECT 1;"
# Or via psql:
psql "$env:DATABASE_URL" -c "SELECT version(), current_database();"
```

### 2. Create a Database Backup
```powershell
pg_dump "$env:DATABASE_URL" --format=custom --no-owner --file="ruvian_crm_pre_stage2_$(Get-Date -Format 'yyyyMMdd_HHmmss').dump"
```

### 3. Apply the Reviewed Prisma Migration
```powershell
# For development / initial migration history creation:
npx prisma migrate dev --name stage2_rbac_branch_history

# Or for production / staging with existing migration history:
npx prisma migrate deploy
```
*(Optional post-migration backfill of legacy records to each company's default HQ branch)*:
```sql
UPDATE "Enquiry" e SET "branchId" = b.id FROM "Branch" b WHERE e."companyId" = b."companyId" AND b."isDefault" = true AND e."branchId" IS NULL;
UPDATE "SiteInspection" s SET "branchId" = b.id FROM "Branch" b WHERE s."companyId" = b."companyId" AND b."isDefault" = true AND s."branchId" IS NULL;
UPDATE "Estimation" est SET "branchId" = b.id FROM "Branch" b WHERE est."companyId" = b."companyId" AND b."isDefault" = true AND est."branchId" IS NULL;
UPDATE "Boq" boq SET "branchId" = b.id FROM "Branch" b WHERE boq."companyId" = b."companyId" AND b."isDefault" = true AND boq."branchId" IS NULL;
UPDATE "Quotation" q SET "branchId" = b.id FROM "Branch" b WHERE q."companyId" = b."companyId" AND b."isDefault" = true AND q."branchId" IS NULL;
UPDATE "Project" p SET "branchId" = b.id FROM "Branch" b WHERE p."companyId" = b."companyId" AND b."isDefault" = true AND p."branchId" IS NULL;
```

### 4. Verify the Resulting Schema
```powershell
npx prisma migrate status
npx prisma validate
npx prisma generate
```

### 5. Test Existing User Login & Tenant Isolation
```powershell
# Run automated Stage 2 RBAC & isolation suite:
npx tsx --test tests/stage2-rbac-branch.test.ts

# Start app and verify health + existing seeded login:
npm run dev
# GET http://localhost:3000/api/health -> {"status":"ok","db":"connected"}
# POST http://localhost:3000/api/auth/login with admin@starfabtech.com
```

---

## 6. Final Verdict

**VERDICT: GO (Safe to Migrate)**

* The Stage 2 schema changes are **100% additive and non-destructive**.
* Existing tenant data, legacy roles, and login credentials are preserved.
* `SYSTEM_ADMIN` and `BRANCH_ADMIN` are strictly separated at the authorization layer.
* **Action Item for Stage 3:** Update `settings/route.ts` + Settings UI to default `allBranchesAccess = false` with explicit `branchIds` selection for newly created `BRANCH_ADMIN` / `SITE_INSPECTOR` users, and add the `@relation` + index for `SiteInspection.inspectorUserId`.
