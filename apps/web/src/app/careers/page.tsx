import { getActiveJobs } from '@/lib/public-content';
import { pageMetadata } from '@/lib/seo';
import { CareersIndex } from './careers-index';

export const metadata = pageMetadata({
  title: 'Careers',
  description: 'Join the team building the technology behind modern political campaigns. See open roles at CampaignSites.',
  path: '/careers',
});

// Server-rendered so job links are crawlable; refreshed every five minutes.
export const revalidate = 300;

export default async function CareersPage() {
  const jobs = await getActiveJobs();
  return <CareersIndex initialJobs={jobs} />;
}
