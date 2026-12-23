# RUVIAN CRM — STAGE 2 CRITICAL SECURITY PATCH

**Date:** 2026-12-23  
**Status:** Patched & Verified (No live database migration applied)

---

## 1. Vulnerabilities Fixed

### Vulnerability 1 (HIGH): Self-Role & Self-Branch Escalation
* **Issue:** Neither `POST /api/v1/settings` (`entity: "user"`) nor `PATCH /api/v1/settings` (`entity: "user_role"`) prevented a user from modifying their own membership (`userId === ctx.userId`). Because `BRANCH_ADMIN` could assign `MANAGER` (which holds `crm:approve` Stage 1 estimation & quotation approval rights), a `BRANCH_ADMIN` could self-promote to `MANAGER`.
* **Fix:**
  * In `POST` (`entity: "user"`), blocked any non-platform-admin user (`!isPlatformAdmin(ctx.role, ctx.isSystemAdmin)`) from modifying their own membership (`403`: `"Users cannot modify their own role or branch assignments"`).
  * In `PATCH` (`entity: "user_role"`), `resolveRoleChangePolicy()` rejects any self-role or self-branch modification for non-platform-admin users (`403`).

### Vulnerability 2 (MEDIUM): Branch Policy Bypass During Role Changes
* **Issue:** `PATCH /api/v1/settings` (`entity: "user_role"`) did not enforce branch-assignment policy when downgrading an `ADMIN` or `GENERAL_MANAGER` to a branch-restricted role (`BRANCH_ADMIN`, `MANAGER`, `SITE_INSPECTOR`, `STAFF`, `VIEWER`), allowing `allBranchesAccess = true` to remain intact or `branchIds` to be empty.
* **Fix:**
  * Added `resolveRoleChangePolicy()` in [src/lib/permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts) and wired it into `PATCH /api/v1/settings` (`entity: "user_role"`).
  * Whenever the target `newRole` is branch-restricted, `allBranchesAccess` is strictly forced to `false`.
  * Existing `branchIds` (or `body.branchIds` if supplied) are validated against active branches in `ctx.companyId` (`403` on cross-company branch IDs). If empty, the company's default HQ branch (`isDefault = true`) is assigned (or `400` if no branch exists).
  * `ADMIN` and `GENERAL_MANAGER` retain company-wide access (`allBranchesAccess = true`) when no branch restriction is specified.

---

## 2. Files Modified
* [src/lib/permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts): Added `RoleChangePolicyInput`, `RoleChangePolicyResult`, and `resolveRoleChangePolicy()`.
* [src/app/api/v1/settings/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/settings/route.ts): Enforced self-modification block in `POST` (`entity: "user"`) and `resolveRoleChangePolicy()` in `PATCH` (`entity: "user_role"`).
* [tests/stage2-rbac-branch.test.ts](file:///c:/Users/harin/Documents/crm-ruhvion/tests/stage2-rbac-branch.test.ts): Added unit & route-handler regression tests (total **10/10 passing**).

---

## 3. Security Rules Enforced
1. No non-platform-admin user (`BRANCH_ADMIN`, `MANAGER`, `GENERAL_MANAGER`, `ADMIN`, `STAFF`, etc.) can modify their own role or branch assignments (`403`).
2. `BRANCH_ADMIN` can manage *other* users strictly within their `allowedBranchIds` (`403` if target is `allBranchesAccess` or outside their branches).
3. Downgrading `ADMIN` / `GENERAL_MANAGER` to any branch-restricted role always forces `allBranchesAccess = false` and assigns valid company branches (or default HQ branch).
4. Cross-company branch IDs in `POST` or `PATCH` are rejected with `403`.
5. Unmodified existing memberships remain untouched.

---

## 4. Test Results & Remaining Limitations

| Check | Scope / Type | Result |
| :--- | :--- | :--- |
| `npx prisma validate` | Schema validation | **Passed** |
| `npm run typecheck` | Full TypeScript check | **Passed** (0 errors) |
| `npx tsx --test tests/stage2-rbac-branch.test.ts` | 9 Unit/Policy tests + 1 API Route Handler test (CSRF/Auth) | **Passed (10/10)** |
| `npx next build` | Full Next.js production build | **Passed** (28/28 static pages and all API routes compiled) |

### Remaining Limitations
* Full authenticated end-to-end HTTP tests (with PostgreSQL `Session` cookies) require a live PostgreSQL instance with `.env` configured (not present in this sandbox).

---

## 5. Final Recommendation
**GO — Stage 2 Security Sign-Off Approved.**  
Both identified vulnerabilities are resolved and verified. Stage 2 is ready for database backup + migration and progression to Stage 3.
