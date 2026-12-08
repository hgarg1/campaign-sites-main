/**
 * PW-237: the looks the last build offered (direction, colors, photo
 * treatment and header), the one in place first. The campaign may pick
 * another for its draft; it goes live with the next publish. A picked look is
 * the campaign's own from then on: later builds keep it whole. A parent
 * org's lock is checked again when one is picked.
 */
import { Prisma, prisma } from '@campaignsites/database';
import { HEADER_VARIANTS, themeInput } from '@campaignsites/site-spec';
import type { LookOptionIn } from './apply-generated';
import { lockedThemeChanges, resolveSiteDesignLock } from './site-design-lock';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : v);

export interface LookOptions {
  runId: string;
  options: LookOptionIn[];
  /** The option now on the draft, or null when the theme has been changed since. */
  chosen: number | null;
}

function storedOptions(campaignInfo: unknown): { runId: string; options: LookOptionIn[] } | null {
  const stored = obj(obj(campaignInfo).lookOptions);
  const options = Array.isArray(stored.options)
    ? (stored.options as LookOptionIn[]).filter((o) => typeof obj(o).brand === 'string' && typeof obj(o).direction === 'string')
    : [];
  return typeof stored.runId === 'string' && options.length > 1 ? { runId: stored.runId, options } : null;
}

/** Whether the draft's theme and header are this option. */
function isOn(siteDraft: unknown, o: LookOptionIn): boolean {
  const theme = obj(obj(siteDraft).theme);
  const header = obj(obj(obj(siteDraft).chrome).header).variant ?? 'solid';
  return (
    theme.direction === o.direction &&
    lower(theme.brand) === lower(o.brand) &&
    lower(theme.accent) === lower(o.accent) &&
    (theme.imageTreatment ?? 'natural') === o.imageTreatment &&
    header === o.header
  );
}

export async function lookOptionsFor(websiteId: string): Promise<LookOptions | null> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { campaignInfo: true, siteDraft: true } });
  const stored = storedOptions(site?.campaignInfo);
  if (!site || !stored) return null;
  const chosen = stored.options.findIndex((o) => isOn(site.siteDraft, o));
  return { ...stored, chosen: chosen < 0 ? null : chosen };
}

export type ChooseLookResult = { ok: true; chosen: number } | { ok: false; status: 404 | 409 | 422; error: string };

export async function chooseLookOption(websiteId: string, index: number): Promise<ChooseLookResult> {
  const owner = await prisma.website.findUnique({ where: { id: websiteId }, select: { organizationId: true } });
  if (!owner) return { ok: false, status: 404, error: 'There are no looks to choose for this site' };
  const lock = await resolveSiteDesignLock(owner.organizationId);

  return prisma.$transaction(async (tx) => {
    const site = await tx.website.findUnique({
      where: { id: websiteId },
      select: { activeRunId: true, campaignInfo: true, siteDraft: true, pages: { where: { path: '/' }, select: { content: true } } },
    });
    const stored = storedOptions(site?.campaignInfo);
    if (!site || !stored) return { ok: false, status: 404, error: 'There are no looks to choose for this site' } as const;
    if (site.activeRunId) return { ok: false, status: 409, error: 'A build is running; pick a look once it finishes' } as const;
    const option = stored.options[index];
    if (!option) return { ok: false, status: 422, error: 'No such look' } as const;

    const draft = obj(site.siteDraft);
    const { ink: _ink, ...current } = obj(draft.theme);
    const theme = {
      ...current,
      direction: option.direction,
      brand: option.brand,
      accent: option.accent,
      ...(option.ink ? { ink: option.ink } : {}),
      imageTreatment: option.imageTreatment,
      ...(option.edge ? { edge: option.edge } : {}),
      ...(option.texture ? { texture: option.texture } : {}),
    };
    const parsed = themeInput.safeParse(theme);
    if (!parsed.success || !(HEADER_VARIANTS as readonly string[]).includes(option.header)) {
      return { ok: false, status: 422, error: 'That look can no longer be used' } as const;
    }
    const locked = lockedThemeChanges(parsed.data, lock);
    if (locked.length) {
      return { ok: false, status: 409, error: `${lock?.sourceOrgName ?? 'A parent organization'} sets the ${locked.join(' and ')} for its campaigns` } as const;
    }
    if (option.header === 'transparent') {
      const sections = obj(site.pages[0]?.content).sections;
      const hero = Array.isArray(sections) ? obj(sections[0]) : {};
      if (hero.type !== 'hero' || (hero.variant !== 'fullBleed' && hero.variant !== 'poster')) {
        return { ok: false, status: 409, error: 'That look needs a full-width photo at the top of the home page' } as const;
      }
    }

    const chrome = obj(draft.chrome);
    await tx.website.update({
      where: { id: websiteId },
      data: {
        siteDraft: { ...draft, theme, chrome: { ...chrome, header: { ...obj(chrome.header), variant: option.header } } } as Prisma.InputJsonValue,
        // The campaign's own choice now: later builds keep the look whole and the direction as picked.
        campaignInfo: { ...obj(site.campaignInfo), lookPicked: true, direction: option.direction } as Prisma.InputJsonValue,
      },
    });
    return { ok: true, chosen: index } as const;
  });
}
