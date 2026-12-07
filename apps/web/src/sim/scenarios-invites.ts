/**
 * PW-316: invite links against PostgreSQL. What a mock cannot show: that only
 * the hash is stored, that a resend retires the old link, that two clicks or
 * a click racing a sign-up make one membership, and that one org cannot touch
 * another's invites.
 */
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/database';
import { scenario, type Ctx } from './harness';
import { buildWorld } from './world';

const G = 'Invites';
const eq = (ctx: Ctx, label: string, actual: unknown, expected: unknown) => ctx.eq(label, JSON.stringify(actual), JSON.stringify(expected));
const lib = () => import('@/lib/org-invites');
const rawOf = (link: string | null) => (link ?? '').split('/invite/')[1] ?? '';
const fresh = () => `invitee-${randomUUID().slice(0, 8)}@sim.local`;

async function world() {
  return buildWorld(prisma, {
    orgs: [{ key: 'campaign' }, { key: 'other' }],
    users: [{ key: 'owner', memberships: ['campaign:OWNER'] }, { key: 'otherOwner', memberships: ['other:OWNER'] }, { key: 'bystander' }],
  });
}

scenario(G, 'A new invitee signs up through the link and joins, once', async (ctx) => {
  const w = await world();
  const { createOrgInvite, findInviteByToken, signUpWithInvite, hashInviteToken } = await lib();
  const email = fresh();
  const made = await createOrgInvite({ organizationId: w.org.campaign, email, role: 'ADMIN', invitedByUserId: w.user.owner });
  const raw = rawOf(made.link);
  ctx.check('a link came back', raw.length >= 40, made.link ?? 'null');
  ctx.eq('only the hash is stored', made.invite.token, hashInviteToken(raw));
  ctx.check('the stored value is not the link', made.invite.token !== raw);
  ctx.eq('the link finds the invite', (await findInviteByToken(raw)).ok, true);

  const r = await signUpWithInvite(raw, { name: 'New Person', passwordHash: 'x' });
  ctx.eq('signed up', r.ok, true);
  if (!r.ok) return;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: r.userId }, select: { email: true, passwordChangedAt: true } });
  ctx.eq('with the invited email', user.email, email);
  ctx.check('and no forced password change', user.passwordChangedAt !== null);
  const member = await prisma.organizationMember.findFirst({ where: { userId: r.userId, organizationId: w.org.campaign }, select: { role: true } });
  ctx.eq('a member with the invited role', member?.role, 'ADMIN');
  eq(ctx, 'the link is used up', await signUpWithInvite(raw, { name: 'Again', passwordHash: 'x' }), { ok: false, reason: 'used' });
  eq(ctx, 'and reads as used', await findInviteByToken(raw), { ok: false, reason: 'used' });
});

scenario(G, 'Two clicks on Join make one membership; a different account is refused', async (ctx) => {
  const w = await world();
  const { createOrgInvite, acceptInvite } = await lib();
  const email = fresh();
  const made = await createOrgInvite({ organizationId: w.org.campaign, email, role: 'MEMBER', invitedByUserId: w.user.owner });
  const raw = rawOf(made.link);
  // The invitee makes an account some other way after the invite went out.
  const invitee = await prisma.user.create({ data: { email, name: 'Later', passwordHash: 'x' }, select: { id: true } });

  eq(ctx, 'someone else signed in is refused', await acceptInvite(raw, w.user.bystander), { ok: false, reason: 'wrong_account' });
  const both = await Promise.all([acceptInvite(raw, invitee.id), acceptInvite(raw, invitee.id)]);
  ctx.eq('one click joined', both.filter((b) => b.ok).length, 1);
  ctx.eq('one membership', await prisma.organizationMember.count({ where: { userId: invitee.id, organizationId: w.org.campaign } }), 1);
  ctx.eq('the bystander joined nothing', await prisma.organizationMember.count({ where: { userId: w.user.bystander } }), 0);
});

scenario(G, 'Resend retires the old link; another org cannot resend or revoke', async (ctx) => {
  const w = await world();
  const { createOrgInvite, resendOrgInvite, revokeOrgInvite, findInviteByToken } = await lib();
  const made = await createOrgInvite({ organizationId: w.org.campaign, email: fresh(), role: 'MEMBER', invitedByUserId: w.user.owner });
  const oldRaw = rawOf(made.link);

  ctx.eq('another org cannot resend it', await resendOrgInvite(w.org.other, made.invite.id), null);
  ctx.eq('another org cannot revoke it', await revokeOrgInvite(w.org.other, made.invite.id), null);
  ctx.eq('still pending', (await prisma.organizationInvite.findUniqueOrThrow({ where: { id: made.invite.id } })).status, 'PENDING');

  const resent = await resendOrgInvite(w.org.campaign, made.invite.id);
  ctx.check('its own org can resend it', resent !== null);
  eq(ctx, 'the old link is dead', await findInviteByToken(oldRaw), { ok: false, reason: 'not_found' });

  const revoked = await revokeOrgInvite(w.org.campaign, made.invite.id);
  ctx.eq('its own org can revoke it', revoked?.status, 'REVOKED');
  ctx.eq('a revoked invite cannot be resent back to life', await resendOrgInvite(w.org.campaign, made.invite.id), null);
});

scenario(G, 'An expired link is refused, and an existing account is added without a link', async (ctx) => {
  const w = await world();
  const { createOrgInvite, findInviteByToken, signUpWithInvite } = await lib();
  const made = await createOrgInvite({ organizationId: w.org.campaign, email: fresh(), role: 'MEMBER', invitedByUserId: w.user.owner });
  await prisma.organizationInvite.update({ where: { id: made.invite.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  eq(ctx, 'expired', await findInviteByToken(rawOf(made.link)), { ok: false, reason: 'expired' });
  eq(ctx, 'no sign-up on an expired link', await signUpWithInvite(rawOf(made.link), { name: 'Late', passwordHash: 'x' }), { ok: false, reason: 'expired' });
  eq(ctx, 'a made-up token is not found', await findInviteByToken('x'.repeat(43)), { ok: false, reason: 'not_found' });

  const bystander = await prisma.user.findUniqueOrThrow({ where: { id: w.user.bystander }, select: { email: true } });
  const direct = await createOrgInvite({ organizationId: w.org.campaign, email: bystander.email.toUpperCase(), role: 'MEMBER', invitedByUserId: w.user.owner });
  eq(ctx, 'an existing account is added at once, with no link or email', [direct.added, direct.link, direct.emailed, direct.invite.status], [true, null, false, 'ACCEPTED']);
});
