import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, hashPassword, logAudit, requireTenant } from "@/lib/auth";
import {
  canAssignRole,
  canManageWorkspaceUsers,
  canModifyMember,
  canPerform,
  canViewPrices,
  canViewUserList,
  isPlatformAdmin,
  normalizeExtraAccess,
  resolveNewMembershipBranchPolicy,
  resolveRoleChangePolicy,
} from "@/lib/permissions";
import { handleApiError, num } from "@/lib/api";

/** A Project Engineer sees only their own projects, so the login has to say which employee they are. */
async function checkLinkedEmployee(companyId: string, role: string, extraAccess: { linkedEmployeeId?: string | null }) {
  const employeeId = extraAccess.linkedEmployeeId;
  if (!employeeId) {
    return role === "PROJECT_ENGINEER" ? "Choose the Linked Employee for this Project Engineer, so they see their own projects" : null;
  }
  const found = await prisma.employee.count({ where: { id: employeeId, companyId } });
  return found ? null : "The linked employee was not found in this company";
}

export async function GET(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { companyId } = ctx;

  try {
    const [myUser, company, branches, memberships, employees, taxCodes, sequences, services, expenseHeaders, gradeCategories, termsTemplates, designations] =
      await Promise.all([
        prisma.user.findUnique({
          where: { id: ctx.userId },
          select: { id: true, email: true, fullName: true, username: true, phone: true, jobTitle: true, avatarUrl: true },
        }),
        prisma.company.findUnique({ where: { id: companyId } }),
        prisma.branch.findMany({
          where: { companyId, isActive: true, ...(ctx.allBranchesAccess ? {} : { id: { in: ctx.allowedBranchIds } }) },
          orderBy: { isDefault: "desc" },
        }),
        prisma.membership.findMany({
          where: { companyId },
          include: {
            user: { select: { id: true, email: true, fullName: true, username: true, lastLoginAt: true, isActive: true, isSystemAdmin: true } },
            branchAssignments: { select: { branchId: true, branch: { select: { id: true, name: true, code: true } } } },
          },
          orderBy: { createdAt: "asc" },
        }),
        prisma.employee.findMany({
          where: { companyId, isActive: true },
          select: { id: true, fullName: true, empCode: true, designation: true },
          orderBy: { fullName: "asc" },
        }),
        prisma.taxCode.findMany({ where: { companyId, isActive: true }, orderBy: { isDefault: "desc" } }),
        prisma.numberSequence.findMany({ where: { companyId }, orderBy: { docType: "asc" } }),
        prisma.serviceItem.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
        prisma.expenseHeader.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
        prisma.gradeCategory.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
        prisma.termsTemplate.findMany({ where: { companyId }, orderBy: { docType: "asc" } }),
        prisma.designation.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
      ]);

    const seesUsers = canViewUserList(ctx.role, ctx.isSystemAdmin);
    const showPrices = canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
    return NextResponse.json({
      myProfile: myUser ? { ...myUser, role: ctx.role } : null,
      company: company ? { ...company, defaultTaxRate: num(company.defaultTaxRate) } : null,
      branches,
      users: (seesUsers ? memberships : []).map((m) => ({
        membershipId: m.id,
        role: m.role,
        allBranchesAccess: m.allBranchesAccess,
        extraAccess: normalizeExtraAccess(m.extraAccess),
        branchIds: m.branchAssignments.map((b) => b.branchId),
        branches: m.branchAssignments.map((b) => b.branch),
        ...m.user,
        isActive: m.isActive && m.user.isActive,
      })),
      employees: seesUsers ? employees : [],
      taxCodes: taxCodes.map((t) => ({ ...t, rate: num(t.rate) })),
      sequences,
      services: services.map((s) => ({ ...s, defaultRate: showPrices ? num(s.defaultRate) : null })),
      expenseHeaders,
      gradeCategories,
      termsTemplates,
      designations,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "settings", action: "create" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const body = await req.json();
  const entity = String(body.entity || "");

  try {
    if (entity === "branch") {
      if (!ctx.allBranchesAccess) {
        return NextResponse.json({ error: "Only company-wide admins can create new branches" }, { status: 403 });
      }
      const data = z.object({ name: z.string().min(2), code: z.string().min(2).max(10), address: z.string().optional(), phone: z.string().optional() }).parse(body);
      const b = await prisma.branch.create({ data: { companyId: ctx.companyId, name: data.name, code: data.code.toUpperCase(), address: data.address || null, phone: data.phone || null } });
      return NextResponse.json(b, { status: 201 });
    }

    if (entity === "user") {
      if (!canManageWorkspaceUsers(ctx.role, ctx.isSystemAdmin)) {
        return NextResponse.json({ error: "Only ADMIN, GENERAL_MANAGER, or BRANCH_ADMIN can create or invite workspace users" }, { status: 403 });
      }
      const data = z.object({
        fullName: z.string().min(2),
        email: z.string().email(),
        username: z.string().optional(),
        password: z.string().min(8),
        role: z.nativeEnum(Role).default(Role.STAFF),
        allBranchesAccess: z.boolean().optional(),
        branchIds: z.array(z.string()).optional(),
        extraAccess: z.any().optional(),
      }).parse(body);

      if (!canAssignRole(ctx.role, ctx.isSystemAdmin, data.role)) {
        return NextResponse.json({ error: `Your role (${ctx.role}) cannot assign role ${data.role}` }, { status: 403 });
      }

      const linkError = await checkLinkedEmployee(ctx.companyId, data.role, normalizeExtraAccess(data.extraAccess));
      if (linkError) return NextResponse.json({ error: linkError }, { status: 400 });

      const requestedBranchIds = data.branchIds ?? [];
      const companyBranches = await prisma.branch.findMany({
        where: { companyId: ctx.companyId, isActive: true },
        select: { id: true },
      });

      const policy = resolveNewMembershipBranchPolicy({
        targetRole: data.role,
        requestedBranchIds,
        explicitAllBranchesAccess: data.allBranchesAccess,
        actorAllBranchesAccess: ctx.allBranchesAccess,
        actorAllowedBranchIds: ctx.allowedBranchIds,
        companyValidBranchIds: companyBranches.map((b) => b.id),
      });

      if (!policy.ok) {
        return NextResponse.json({ error: policy.error }, { status: policy.status });
      }

      const email = data.email.toLowerCase().trim();
      let user = await prisma.user.findUnique({ where: { email } });
      if (!user) {
        const passwordHash = await hashPassword(data.password);
        user = await prisma.user.create({
          data: { email, username: data.username || null, fullName: data.fullName, passwordHash },
        });
      }

      const existingMembership = await prisma.membership.findUnique({
        where: { companyId_userId: { companyId: ctx.companyId, userId: user.id } },
        include: { branchAssignments: { select: { branchId: true } } },
      });

      if (user.id === ctx.userId && !isPlatformAdmin(ctx.role, ctx.isSystemAdmin)) {
        return NextResponse.json({ error: "Users cannot modify their own role or branch assignments" }, { status: 403 });
      }

      // "Add user" must never change someone who already works here; that goes through user_role and its checks
      if (existingMembership?.isActive) {
        return NextResponse.json({ error: "This person is already a user in this company. Change their role from the users list." }, { status: 409 });
      }
      if (existingMembership) {
        const outsideScope =
          !ctx.allBranchesAccess &&
          (existingMembership.allBranchesAccess ||
            existingMembership.branchAssignments.some((b) => !ctx.allowedBranchIds.includes(b.branchId)));
        if (outsideScope || !canModifyMember(ctx.role, ctx.isSystemAdmin, existingMembership.role, user.isSystemAdmin)) {
          return NextResponse.json({ error: "You do not have permission to reactivate this user" }, { status: 403 });
        }
      }

      const cleanExtraAccess = data.extraAccess ? normalizeExtraAccess(data.extraAccess) : undefined;
      const membership = existingMembership
        ? await prisma.membership.update({
            where: { id: existingMembership.id },
            data: {
              role: data.role,
              allBranchesAccess: policy.allBranchesAccess,
              ...(cleanExtraAccess ? { extraAccess: cleanExtraAccess as any } : {}),
              isActive: true,
            },
          })
        : await prisma.membership.create({
            data: {
              companyId: ctx.companyId,
              userId: user.id,
              role: data.role,
              allBranchesAccess: policy.allBranchesAccess,
              ...(cleanExtraAccess ? { extraAccess: cleanExtraAccess as any } : {}),
            },
          });

      if (policy.assignedBranchIds.length > 0) {
        await prisma.membershipBranch.deleteMany({ where: { membershipId: membership.id } });
        await prisma.membershipBranch.createMany({
          data: policy.assignedBranchIds.map((branchId) => ({ membershipId: membership.id, branchId })),
        });
      }

      await logAudit(ctx.companyId, ctx.userId, "INVITE", "User", user.id, `Assigned ${user.email} as ${data.role}`);
      return NextResponse.json(membership, { status: 201 });
    }

    if (entity === "tax_code") {
      const data = z.object({ name: z.string().min(2), code: z.string().min(2).max(12), rate: z.coerce.number().min(0).max(50) }).parse(body);
      const tc = await prisma.taxCode.create({ data: { companyId: ctx.companyId, name: data.name, code: data.code.toUpperCase(), rate: data.rate } });
      return NextResponse.json(tc, { status: 201 });
    }

    if (entity === "service") {
      const data = z.object({
        name: z.string().min(2),
        category: z.string().default("General"),
        parentName: z.string().optional(),
        unit: z.string().default("LOT"),
        defaultRate: z.coerce.number().min(0).default(0),
        reminderDays: z.coerce.number().int().min(0).optional().nullable(),
        smsTemplate: z.string().optional(),
      }).parse(body);
      const svc = await prisma.serviceItem.create({ data: { companyId: ctx.companyId, ...data } });
      return NextResponse.json(svc, { status: 201 });
    }

    if (entity === "designation") {
      const data = z.object({ name: z.string().min(2), department: z.string().optional() }).parse(body);
      const d = await prisma.designation.create({ data: { companyId: ctx.companyId, name: data.name.trim(), department: data.department?.trim() || null } });
      return NextResponse.json(d, { status: 201 });
    }

    if (entity === "expense_header") {
      const data = z.object({ name: z.string().min(2) }).parse(body);
      const h = await prisma.expenseHeader.create({ data: { companyId: ctx.companyId, name: data.name.toUpperCase() } });
      return NextResponse.json(h, { status: 201 });
    }

    if (entity === "grade_category") {
      const data = z.object({ name: z.string().min(2) }).parse(body);
      const g = await prisma.gradeCategory.create({ data: { companyId: ctx.companyId, name: data.name } });
      return NextResponse.json(g, { status: 201 });
    }

    if (entity === "terms") {
      const data = z.object({ docType: z.string().min(2), title: z.string().min(2), content: z.string().min(5) }).parse(body);
      const t = await prisma.termsTemplate.create({ data: { companyId: ctx.companyId, ...data } });
      return NextResponse.json(t, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  const body = await req.json();
  const entity = String(body.entity || "");

  // Allow any authenticated user to update their own profile or dismiss onboarding banner; require settings:edit for everything else
  const auth = entity === "my_profile" || entity === "notifications_read" || (entity === "company" && Object.keys(body).length === 2 && "onboardingDismissed" in body)
    ? await requireTenant(req)
    : await requireTenant(req, undefined, { module: "settings", action: "edit" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;

  try {
    if (entity === "my_profile") {
      const data = z.object({
        fullName: z.string().min(2),
        username: z.string().optional(),
        phone: z.string().optional(),
        jobTitle: z.string().optional(),
        avatarUrl: z.string().optional(),
      }).parse(body);

      const updated = await prisma.user.update({
        where: { id: ctx.userId },
        data: {
          fullName: data.fullName.trim(),
          username: data.username?.trim() || null,
          phone: data.phone?.trim() || null,
          jobTitle: data.jobTitle?.trim() || null,
          avatarUrl: data.avatarUrl?.trim() || null,
        },
        select: { id: true, email: true, fullName: true, username: true, phone: true, jobTitle: true, avatarUrl: true },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "User", ctx.userId, `Updated personal profile (${updated.fullName})`);
      return NextResponse.json(updated);
    }
    if (entity === "company") {
      const data = z.object({
        name: z.string().min(2).optional(),
        legalName: z.string().optional(),
        trnNumber: z.string().optional(),
        docCode: z.string().optional(),
        country: z.string().optional(),
        currency: z.string().optional(),
        defaultTaxRate: z.coerce.number().min(0).max(50).optional(),
        email: z.string().optional(),
        phone: z.string().optional(),
        mobile: z.string().optional(),
        address: z.string().optional(),
        logoUrl: z.string().optional(),
        onboardingDismissed: z.boolean().optional(),
      }).parse(body);
      const updated = await prisma.company.update({ where: { id: ctx.companyId }, data });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Company", ctx.companyId, "Updated company settings");
      return NextResponse.json(updated);
    }

    if (entity === "branch") {
      if (!canAccessBranchRecord(ctx, String(body.id))) {
        return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      }
      const updated = await prisma.branch.updateMany({
        where: { id: String(body.id), companyId: ctx.companyId },
        data: {
          name: body.name ? String(body.name) : undefined,
          code: body.code ? String(body.code).toUpperCase() : undefined,
          address: body.address !== undefined ? String(body.address || "") : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Branch not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "user_role") {
      if (!canManageWorkspaceUsers(ctx.role, ctx.isSystemAdmin)) {
        return NextResponse.json({ error: "Insufficient permissions to modify user roles" }, { status: 403 });
      }
      const roleVal = z.nativeEnum(Role).parse(body.role);

      const [targetMembership, companyBranches] = await Promise.all([
        prisma.membership.findFirst({
          where: { id: String(body.id), companyId: ctx.companyId },
          include: { branchAssignments: { select: { branchId: true } }, user: { select: { isSystemAdmin: true } } },
        }),
        prisma.branch.findMany({
          where: { companyId: ctx.companyId, isActive: true },
          select: { id: true, isDefault: true },
        }),
      ]);
      if (!targetMembership) return NextResponse.json({ error: "User membership not found" }, { status: 404 });

      const policy = resolveRoleChangePolicy({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        actorIsSystemAdmin: ctx.isSystemAdmin,
        actorAllBranchesAccess: ctx.allBranchesAccess,
        actorAllowedBranchIds: ctx.allowedBranchIds,
        targetUserId: targetMembership.userId,
        targetCurrentRole: targetMembership.role,
        targetIsSystemAdmin: targetMembership.user.isSystemAdmin,
        targetCurrentAllBranchesAccess: targetMembership.allBranchesAccess,
        targetCurrentBranchIds: targetMembership.branchAssignments.map((b) => b.branchId),
        newRole: roleVal,
        requestedBranchIds: Array.isArray(body.branchIds) ? body.branchIds.map(String) : undefined,
        explicitAllBranchesAccess: body.allBranchesAccess !== undefined ? Boolean(body.allBranchesAccess) : undefined,
        companyValidBranchIds: companyBranches.map((b) => b.id),
        defaultBranchId: companyBranches.find((b) => b.isDefault)?.id ?? ctx.defaultBranchId,
      });

      if (!policy.ok) {
        return NextResponse.json({ error: policy.error }, { status: policy.status });
      }

      // Panels chosen for the old role don't carry over to a new one; the linked employee does.
      const current = normalizeExtraAccess(targetMembership.extraAccess);
      const nextAccess =
        body.extraAccess !== undefined
          ? normalizeExtraAccess(body.extraAccess)
          : roleVal !== targetMembership.role
            ? { linkedEmployeeId: current.linkedEmployeeId }
            : current;
      const linkError = await checkLinkedEmployee(ctx.companyId, roleVal, nextAccess);
      if (linkError) return NextResponse.json({ error: linkError }, { status: 400 });

      await prisma.membership.update({
        where: { id: targetMembership.id },
        data: {
          role: roleVal,
          allBranchesAccess: policy.allBranchesAccess,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
          extraAccess: nextAccess as any,
        },
      });

      if (policy.shouldUpdateBranches) {
        await prisma.membershipBranch.deleteMany({ where: { membershipId: targetMembership.id } });
        if (policy.assignedBranchIds.length > 0) {
          await prisma.membershipBranch.createMany({
            data: policy.assignedBranchIds.map((branchId) => ({ membershipId: targetMembership.id, branchId })),
          });
        }
      }

      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Membership", String(body.id), `Changed role to ${roleVal}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "user_access") {
      if (!canManageWorkspaceUsers(ctx.role, ctx.isSystemAdmin)) {
        return NextResponse.json({ error: "Insufficient permissions to modify user panel access" }, { status: 403 });
      }
      const targetMembership = await prisma.membership.findFirst({
        where: { id: String(body.id), companyId: ctx.companyId },
        include: { branchAssignments: { select: { branchId: true } }, user: { select: { isSystemAdmin: true } } },
      });
      if (!targetMembership) return NextResponse.json({ error: "User membership not found" }, { status: 404 });
      if (!canModifyMember(ctx.role, ctx.isSystemAdmin, targetMembership.role, targetMembership.user.isSystemAdmin)) {
        return NextResponse.json({ error: `Your role (${ctx.role}) cannot modify a member with role ${targetMembership.role}` }, { status: 403 });
      }
      if (
        !ctx.allBranchesAccess &&
        (targetMembership.allBranchesAccess ||
          targetMembership.branchAssignments.some((b) => !ctx.allowedBranchIds.includes(b.branchId)))
      ) {
        return NextResponse.json({ error: "Branch Admin cannot modify users outside their permitted branches" }, { status: 403 });
      }
      const cleanExtra = normalizeExtraAccess(body.extraAccess);
      const linkError = await checkLinkedEmployee(ctx.companyId, targetMembership.role, cleanExtra);
      if (linkError) return NextResponse.json({ error: linkError }, { status: 400 });
      await prisma.membership.update({
        where: { id: targetMembership.id },
        data: { extraAccess: cleanExtra as any },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Membership", targetMembership.id, "Updated user panel & extra view permissions");
      return NextResponse.json({ ok: true, extraAccess: cleanExtra });
    }

    if (entity === "tax_code") {
      const updated = await prisma.taxCode.updateMany({
        where: { id: String(body.id), companyId: ctx.companyId },
        data: {
          name: body.name ? String(body.name) : undefined,
          code: body.code ? String(body.code).toUpperCase() : undefined,
          rate: body.rate !== undefined ? num(body.rate) : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Tax code not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "service") {
      const updated = await prisma.serviceItem.updateMany({
        where: { id: String(body.id), companyId: ctx.companyId },
        data: {
          name: body.name ? String(body.name) : undefined,
          category: body.category ? String(body.category) : undefined,
          unit: body.unit ? String(body.unit) : undefined,
          defaultRate: body.defaultRate !== undefined ? num(body.defaultRate) : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Service not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "expense_header") {
      const updated = await prisma.expenseHeader.updateMany({
        where: { id: String(body.id), companyId: ctx.companyId },
        data: { name: String(body.name).toUpperCase() },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Expense header not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "grade_category") {
      const updated = await prisma.gradeCategory.updateMany({
        where: { id: String(body.id), companyId: ctx.companyId },
        data: { name: String(body.name) },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Category not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "notifications_read") {
      await prisma.notification.updateMany({ where: { companyId: ctx.companyId }, data: { isRead: true } });
      return NextResponse.json({ ok: true });
    }

    if (entity === "sequence") {
      const updated = await prisma.numberSequence.updateMany({
        where: { id: String(body.id), companyId: ctx.companyId },
        data: { prefix: String(body.prefix) },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Sequence not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unsupported patch entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "settings", action: "delete" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const url = new URL(req.url);
  const entity = url.searchParams.get("entity") || "";
  const id = url.searchParams.get("id") || "";
  if (!entity || !id) return NextResponse.json({ error: "entity and id are required" }, { status: 400 });

  try {
    if (entity === "branch") {
      const b = await prisma.branch.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!b || b.isDefault) return NextResponse.json({ error: "Default HQ branch cannot be archived" }, { status: 400 });
      if (!canAccessBranchRecord(ctx, b.id)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.branch.update({ where: { id: b.id }, data: { isActive: false } });
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    if (entity === "user") {
      if (!canManageWorkspaceUsers(ctx.role, ctx.isSystemAdmin)) {
        return NextResponse.json({ error: "Insufficient permissions to deactivate users" }, { status: 403 });
      }
      const m = await prisma.membership.findFirst({
        where: { id, companyId: ctx.companyId },
        include: { branchAssignments: { select: { branchId: true } }, user: { select: { isSystemAdmin: true } } },
      });
      if (!m) return NextResponse.json({ error: "User not found" }, { status: 404 });
      if (m.userId === ctx.userId) return NextResponse.json({ error: "You cannot deactivate your own admin account" }, { status: 400 });
      if (!canModifyMember(ctx.role, ctx.isSystemAdmin, m.role, m.user.isSystemAdmin)) {
        return NextResponse.json({ error: `Your role (${ctx.role}) cannot deactivate a member with role ${m.role}` }, { status: 403 });
      }
      if (!ctx.allBranchesAccess) {
        const targetBranches = m.branchAssignments.map((b) => b.branchId);
        if (m.allBranchesAccess || targetBranches.some((bid) => !ctx.allowedBranchIds.includes(bid))) {
          return NextResponse.json({ error: "Branch Admin cannot deactivate users outside their permitted branches" }, { status: 403 });
        }
      }
      await prisma.membership.update({ where: { id: m.id }, data: { isActive: false } });
      await logAudit(ctx.companyId, ctx.userId, "ARCHIVE", "Membership", m.id, `Deactivated user membership ${m.id}`);
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    if (entity === "tax_code") {
      const t = await prisma.taxCode.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!t || t.isDefault) return NextResponse.json({ error: "Default tax code cannot be archived" }, { status: 400 });
      await prisma.taxCode.update({ where: { id: t.id }, data: { isActive: false } });
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    if (entity === "service") {
      const updated = await prisma.serviceItem.updateMany({ where: { id, companyId: ctx.companyId }, data: { isActive: false } });
      if (updated.count === 0) return NextResponse.json({ error: "Service not found" }, { status: 404 });
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    if (entity === "expense_header") {
      const updated = await prisma.expenseHeader.updateMany({ where: { id, companyId: ctx.companyId }, data: { isActive: false } });
      if (updated.count === 0) return NextResponse.json({ error: "Header not found" }, { status: 404 });
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    if (entity === "grade_category") {
      const updated = await prisma.gradeCategory.updateMany({ where: { id, companyId: ctx.companyId }, data: { isActive: false } });
      if (updated.count === 0) return NextResponse.json({ error: "Category not found" }, { status: 404 });
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    if (entity === "designation") {
      const updated = await prisma.designation.updateMany({ where: { id, companyId: ctx.companyId }, data: { isActive: false } });
      if (updated.count === 0) return NextResponse.json({ error: "Designation not found" }, { status: 404 });
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    return NextResponse.json({ error: "Unsupported delete entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}
