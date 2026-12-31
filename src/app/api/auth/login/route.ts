import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createSession, logAudit, setSessionCookie, verifyPassword } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { checkRateLimitHybrid, verifySameOrigin } from "@/lib/security";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  companySlug: z.string().optional(),
  remember: z.boolean().optional().default(true),
});

/** Notes a refused sign-in on an existing account, in each company it belongs to. The visitor's answer stays the same. */
async function noteRefused(userId: string, fullName: string, reason: string) {
  const memberships = await prisma.membership.findMany({ where: { userId }, select: { companyId: true } });
  for (const m of memberships) await logAudit(m.companyId, userId, "LOGIN_FAILED", "User", userId, `Sign-in refused for ${fullName}: ${reason}`);
}

export async function POST(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;
  const limited = await checkRateLimitHybrid(req, "auth_login", 10, 15 * 60 * 1000);
  if (limited) return limited;
  try {
    const data = loginSchema.parse(await req.json());
    const email = data.email.toLowerCase().trim();

    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        memberships: {
          where: { isActive: true, company: { isActive: true } },
          include: { company: true },
        },
      },
    });

    if (!user || !user.isActive) {
      if (user) await noteRefused(user.id, user.fullName, "the account is inactive");
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }

    const valid = await verifyPassword(data.password, user.passwordHash);
    if (!valid) {
      await noteRefused(user.id, user.fullName, "wrong password");
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }

    if (user.memberships.length === 0) {
      await noteRefused(user.id, user.fullName, "the account is inactive");
      return NextResponse.json({ error: "No active company workspace assigned to this account" }, { status: 403 });
    }

    const selected = data.companySlug
      ? user.memberships.find((m) => m.company.slug === data.companySlug)
      : user.memberships[0];

    if (!selected) {
      return NextResponse.json({ error: "You do not have access to the selected company workspace" }, { status: 403 });
    }

    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const { jwt, expiresAt, session } = await createSession(user.id, selected.company.id, data.remember);
    await setSessionCookie(jwt, expiresAt, data.remember);
    await logAudit(selected.company.id, user.id, "LOGIN", "User", user.id, `${user.fullName} signed in`, session.id);

    return NextResponse.json({
      ok: true,
      company: {
        id: selected.company.id,
        name: selected.company.name,
        slug: selected.company.slug,
        currency: selected.company.currency,
      },
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        role: selected.role,
      },
      companies: user.memberships.map((m) => ({
        id: m.company.id,
        name: m.company.name,
        slug: m.company.slug,
        role: m.role,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
