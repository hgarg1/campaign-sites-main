import { prisma } from '@/lib/database';
import { logger } from './logger';
import { isDatabaseEnabled } from './runtime-config';

/**
 * Server-side reads of the public blog and careers content, for the pages that
 * must render it into HTML (the indexes and the sitemap); the filters match
 * /api/blog and /api/careers.
 *
 * SEO-30: a failed read throws. These pages are regenerated in the background
 * (ISR), and Next keeps serving the last good page when a regeneration throws;
 * an empty list instead replaced it with an empty, noindex index and a sitemap
 * without the posts. Only a build, which may run without a database, gets the
 * empty list, and the first regeneration fills the page in.
 */
const IN_BUILD = () => process.env.NEXT_PHASE === 'phase-production-build';

function failed(what: string, error: unknown): [] {
  logger.error(`Failed to load ${what}`, 'lib/public-content', error);
  if (IN_BUILD()) return [];
  throw error instanceof Error ? error : new Error(`Failed to load ${what}`);
}

export type PublicPostSummary = {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  author: string;
  coverImage?: string;
  tags: string[];
  publishedAt: string;
  updatedAt: string;
};

export type PublicJobSummary = {
  id: string;
  slug: string;
  title: string;
  department: string;
  location: string;
  type: string;
  description: string;
  featured: boolean;
  active: boolean;
  updatedAt: string;
};

export async function getPublishedPosts(): Promise<PublicPostSummary[]> {
  if (!isDatabaseEnabled()) return [];

  try {
    const posts = await prisma.blogPost.findMany({
      where: { published: true },
      orderBy: { publishedAt: 'desc' },
      select: {
        id: true,
        slug: true,
        title: true,
        excerpt: true,
        author: true,
        coverImage: true,
        tags: true,
        publishedAt: true,
        updatedAt: true,
      },
    });

    return posts.map((post) => ({
      ...post,
      coverImage: post.coverImage ?? undefined,
      publishedAt: (post.publishedAt ?? post.updatedAt).toISOString(),
      updatedAt: post.updatedAt.toISOString(),
    }));
  } catch (error) {
    return failed('published posts', error);
  }
}

export async function getActiveJobs(): Promise<PublicJobSummary[]> {
  if (!isDatabaseEnabled()) return [];

  try {
    const jobs = await prisma.jobOpening.findMany({
      where: { active: true },
      orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        slug: true,
        title: true,
        department: true,
        location: true,
        type: true,
        description: true,
        featured: true,
        active: true,
        updatedAt: true,
      },
    });

    return jobs.map((job) => ({ ...job, updatedAt: job.updatedAt.toISOString() }));
  } catch (error) {
    return failed('job openings', error);
  }
}
