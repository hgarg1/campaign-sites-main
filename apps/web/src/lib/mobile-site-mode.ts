import type { SiteMode } from '@prisma/client';
import type { MobileAdminSiteMode } from '@campaignsites/api-types';

/** A website's mode in the app's words (MOB-33, MOB-37). On its own, so a screen's lib takes it without the website actions' dependencies. */
export const MODE: Record<SiteMode, MobileAdminSiteMode> = { NORMAL: 'normal', MAINTENANCE: 'maintenance', SUSPENDED: 'suspended', ARCHIVED: 'archived' };
