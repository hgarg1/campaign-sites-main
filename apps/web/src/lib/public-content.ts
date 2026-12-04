import { prisma } from '@/lib/database';
import { logger } from './logger';
import { isDatabaseEnabled } from './runtime-config';

/**
 * Server-side reads of the public blog and careers content, for the pages that
 * must render it into HTML (the indexes and the sitemap). Both return an empty
 * list rather than throw, so a database outage degrades these pages instead of
 * failing them; the filters match /api/blog and /api/careers.
 */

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
    logger.error('Failed to load published posts', 'lib/public-content', error);
    return [];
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
    logger.error('Failed to load job openings', 'lib/public-content', error);
    return [];
  }
}
