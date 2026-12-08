import { getActiveJobs } from '@/lib/public-content';
import { pageMetadata } from '@/lib/seo';
import { CareersIndex } from './careers-index';

const META = {
  title: 'Careers',
  description: 'Join the team building the technology behind modern political campaigns. See open roles at CampaignSites.',
  path: '/careers',
};

/** SEO-40: a careers page with no openings is a thin page, kept out of the index (and the sitemap) until it has something. */
export async function generateMetadata() {
  const jobs = await getActiveJobs();
  return pageMetadata({ ...META, noindex: jobs.length === 0 });
}

// Server-rendered so job links are crawlable; refreshed every five minutes.
export const revalidate = 300;

export default async function CareersPage() {
  const jobs = await getActiveJobs();
  return <CareersIndex initialJobs={jobs} />;
}
