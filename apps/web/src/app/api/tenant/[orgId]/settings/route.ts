import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { enforceSystemPolicy } from '@/app/api/tenant/auth-utils';
import { getRequestUserId } from '@/lib/request-session';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/** The fields that change how the portal looks, which the `branding` policy resource governs. */
const BRANDING_FIELDS = ['primaryColor', 'secondaryColor', 'accentColor', 'sidebarFrom', 'sidebarTo', 'topbarBg', 'logoUrl', 'faviconUrl'] as const;

async function verifyOrgMember(userId: string, orgId: string, requiredRoles?: string[]) {
  const member = await prisma.organizationMember.findFirst({
    where: { userId, organizationId: orgId },
  });
  if (!member) return null;
  if (requiredRoles && !requiredRoles.includes(member.role)) return null;
  return member;
}

export async function GET(req: NextRequest, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const userId = await getRequestUserId(undefined, { allowMobile: true });
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const member = await verifyOrgMember(userId, params.orgId);
  if (!member) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const org = await prisma.organization.findUnique({
      where: { id: params.orgId },
    });

    if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const branding = org.branding as any;

    return NextResponse.json({
      name: org.name,
      slug: org.slug,
      description: (org as any).description ?? null,
      primaryColor: branding?.primaryColor ?? null,
      secondaryColor: branding?.secondaryColor ?? null,
      accentColor: branding?.accentColor ?? null,
      sidebarFrom: branding?.sidebarFrom ?? null,
      sidebarTo: branding?.sidebarTo ?? null,
      topbarBg: branding?.topbarBg ?? null,
      logoUrl: branding?.logoUrl ?? null,
      faviconUrl: branding?.faviconUrl ?? null,
      customDomain: org.customDomain ?? null,
      notifyOnBuildComplete: branding?.notifyOnBuildComplete ?? true,
      notifyOnBuildFailed: branding?.notifyOnBuildFailed ?? true,
      notifyOnTeamChanges: branding?.notifyOnTeamChanges ?? false,
      autoPublishOnApproval: branding?.autoPublishOnApproval ?? true,
      webhookUrl: branding?.webhookUrl ?? null,
      webhookLog: branding?.webhookLog ?? [],
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const userId = await getRequestUserId(undefined, { allowMobile: true });
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const member = await verifyOrgMember(userId, params.orgId, ['OWNER', 'ADMIN']);
  if (!member) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  let body: Record<string, any>;
  try {
    body = (await req.json()) as Record<string, any>;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
  } catch {
    return NextResponse.json({ error: 'Body must be a JSON object' }, { status: 400 });
  }

  const denied = await enforceSystemPolicy(params.orgId, 'settings', 'update');
  if (denied) return denied;
  // The portal's look has its own restriction: a policy may lock branding while settings stay open.
  if (BRANDING_FIELDS.some((f) => body[f] !== undefined)) {
    const brandingDenied = await enforceSystemPolicy(params.orgId, 'branding', 'update');
    if (brandingDenied) return brandingDenied;
  }

  try {
    const {
      name,
      slug,
      description,
      primaryColor,
      secondaryColor,
      accentColor,
      sidebarFrom,
      sidebarTo,
      topbarBg,
      logoUrl,
      faviconUrl,
      customDomain,
      notifyOnBuildComplete,
      notifyOnBuildFailed,
      notifyOnTeamChanges,
      autoPublishOnApproval,
      webhookUrl,
    } = body;

    // Read current branding to merge — avoids clobbering unrelated branding fields
    const currentOrg = await prisma.organization.findUnique({ where: { id: params.orgId } });
    const currentBranding = (currentOrg?.branding as any) ?? {};
    const newBranding = {
      ...currentBranding,
      ...(primaryColor !== undefined && { primaryColor }),
      ...(secondaryColor !== undefined && { secondaryColor }),
      ...(accentColor !== undefined && { accentColor }),
      ...(sidebarFrom !== undefined && { sidebarFrom }),
      ...(sidebarTo !== undefined && { sidebarTo }),
      ...(topbarBg !== undefined && { topbarBg }),
      ...(logoUrl !== undefined && { logoUrl }),
      ...(faviconUrl !== undefined && { faviconUrl }),
      ...(notifyOnBuildComplete !== undefined && { notifyOnBuildComplete }),
      ...(notifyOnBuildFailed !== undefined && { notifyOnBuildFailed }),
      ...(notifyOnTeamChanges !== undefined && { notifyOnTeamChanges }),
      // PW-209: publish a release as soon as an approver approves it (default on).
      ...(typeof autoPublishOnApproval === 'boolean' && { autoPublishOnApproval }),
      ...(webhookUrl !== undefined && { webhookUrl }),
    };

    const updated = await prisma.organization.update({
      where: { id: params.orgId },
      data: {
        ...(name && { name }),
        ...(slug && { slug }),
        ...(description !== undefined && { description }),
        ...(customDomain !== undefined && { customDomain }),
        branding: newBranding,
      },
    });

    const branding = updated.branding as any;

    // The admin's organization list shows the name, slug and domain, and the parent's list of
    // children the name and slug: those hear only a change to one of them, not a branding save.
    const renamed = updated.name !== currentOrg?.name || updated.slug !== currentOrg?.slug;
    const listed = renamed || updated.customDomain !== currentOrg?.customDomain;
    publishSoon(
      topics.org(params.orgId).settings,
      topics.org(params.orgId).profile,
      ...(listed ? [topics.admin.organizations] : []),
      ...(renamed && updated.parentId ? [topics.org(updated.parentId).hierarchy] : []),
    );
    return NextResponse.json({
      name: updated.name,
      slug: updated.slug,
      description: (updated as any).description ?? null,
      primaryColor: branding?.primaryColor ?? null,
      secondaryColor: branding?.secondaryColor ?? null,
      accentColor: branding?.accentColor ?? null,
      sidebarFrom: branding?.sidebarFrom ?? null,
      sidebarTo: branding?.sidebarTo ?? null,
      topbarBg: branding?.topbarBg ?? null,
      logoUrl: branding?.logoUrl ?? null,
      faviconUrl: branding?.faviconUrl ?? null,
      customDomain: updated.customDomain ?? null,
      notifyOnBuildComplete: branding?.notifyOnBuildComplete ?? true,
      notifyOnBuildFailed: branding?.notifyOnBuildFailed ?? true,
      notifyOnTeamChanges: branding?.notifyOnTeamChanges ?? false,
      autoPublishOnApproval: branding?.autoPublishOnApproval ?? true,
      webhookUrl: branding?.webhookUrl ?? null,
      webhookLog: branding?.webhookLog ?? [],
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
