import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { pageMetadata } from '@/lib/seo';
import { prisma } from '@/lib/database';
import { getActiveJobs } from '@/lib/public-content';
import { MarketingLayout } from '../../../components/marketing-layout';
import { isDatabaseEnabled } from '../../../lib/runtime-config';
import { ApplicationWizard } from './application-wizard';
import { MotionProvider } from '@/components/ui/MotionProvider';

interface JobDetail {
  id: string;
  slug: string;
  title: string;
  department: string;
  location: string;
  type: string;
  description: string;
  responsibilities: string[];
  qualifications: string[];
  salary: string | null;
  applyUrl: string;
  featured: boolean;
  active: boolean;
  createdAt: Date;
}

type Params = { params: { slug: string } };

/**
 * SEO-30: openings are static pages regenerated hourly (ISR), built ahead for
 * every open role, instead of a per-request read through Redis.
 */
export const revalidate = 3600;

export async function generateStaticParams() {
  return (await getActiveJobs()).map((j) => ({ slug: j.slug }));
}

/**
 * Shared by generateMetadata and the page, so the opening is read once per
 * render. Closed openings are read too: their address says the role closed
 * (and is noindex) rather than a bare 404, for applicants following an old link.
 */
const getJob = cache(async (slug: string): Promise<JobDetail | null> => {
  if (!isDatabaseEnabled()) {
    return null;
  }

  return prisma.jobOpening.findFirst({
    where: { slug },
    select: {
      id: true,
      slug: true,
      title: true,
      department: true,
      location: true,
      type: true,
      description: true,
      responsibilities: true,
      qualifications: true,
      salary: true,
      applyUrl: true,
      featured: true,
      active: true,
      createdAt: true,
    },
  });
});

/*
 * No JobPosting structured data: Google requires applicant location
 * requirements for remote roles, which most openings are, and the schema has
 * nothing to fill them from. Invalid or invented job markup risks a manual
 * action, so this page ships plain metadata until JobOpening carries that data.
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const job = await getJob(params.slug);
  if (!job) {
    return { title: 'Role not found', robots: { index: false, follow: true } };
  }
  if (!job.active) {
    return { title: `${job.title} (closed) · Careers`, robots: { index: false, follow: true } };
  }

  const summary = job.description.replace(/\s+/g, ' ').trim();
  const description =
    summary.length > 155 ? `${summary.slice(0, 152).replace(/\s+\S*$/, '')}…` : summary;

  return pageMetadata({
    title: `${job.title} · Careers`,
    description,
    path: `/careers/${encodeURIComponent(job.slug)}`,
  });
}

export default async function CareerDetailPage({ params }: Params) {
  const job = await getJob(params.slug);

  if (!job) {
    notFound();
  }

  if (!job.active) {
    return (
      <MarketingLayout>
        <section className="px-6 pt-32 pb-24 bg-gradient-to-b from-white via-green-50/20 to-white">
          <div className="max-w-2xl mx-auto text-center">
            <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">{job.title}</h1>
            <p className="text-lg text-gray-600 mb-8">This role has closed and is no longer taking applications.</p>
            <Link
              href="/careers"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-green-600 text-white font-semibold hover:bg-green-700 transition"
            >
              See open roles
            </Link>
          </div>
        </section>
      </MarketingLayout>
    );
  }

  return (
    <MarketingLayout>
      <article className="px-6 pt-24 md:pt-28 pb-16 bg-gradient-to-b from-white via-green-50/20 to-white">
        <div className="max-w-5xl mx-auto">
          <div className="mb-8">
            <Link
              href="/careers"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-green-100 bg-white text-sm font-semibold text-green-700 hover:text-green-800 hover:shadow-sm transition"
            >
              ← Back to Careers
            </Link>
          </div>

          <header className="rounded-3xl border border-green-100 bg-white/90 shadow-sm p-6 md:p-10 lg:p-12 mb-10">
            <div className="mb-5 flex flex-wrap items-center gap-2">
              <span className="text-xs bg-green-100 text-green-700 px-2 py-1 rounded-full font-medium">
                {job.department}
              </span>
              <span className="text-xs bg-gray-100 text-gray-700 px-2 py-1 rounded-full font-medium">
                {job.type}
              </span>
              {job.featured && (
                <span className="text-xs bg-emerald-100 text-emerald-700 px-2 py-1 rounded-full font-semibold">
                  Featured
                </span>
              )}
            </div>

            <h1 className="text-3xl md:text-5xl font-bold tracking-tight mb-5 leading-tight">{job.title}</h1>
            <p className="text-lg text-gray-600 mb-6 leading-relaxed max-w-3xl">{job.description}</p>

            <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600 mb-8">
              <span>📍 {job.location}</span>
              <span>•</span>
              <span>💼 {job.type}</span>
              {job.salary && (
                <>
                  <span>•</span>
                  <span>💰 {job.salary}</span>
                </>
              )}
            </div>

            <div id="apply" className="flex flex-wrap items-center gap-3">
              <a
                href="#application-wizard"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-gradient-to-r from-green-600 to-emerald-600 text-white font-semibold hover:shadow-lg transition hover:scale-105 active:scale-95"
              >
                Apply Now →
              </a>
              <a
                href={job.applyUrl}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-full border border-emerald-200 text-emerald-700 font-semibold hover:bg-emerald-50 transition-colors"
              >
                External Apply Link
              </a>
              <Link
                href="/careers#jobs"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-full border border-gray-300 text-gray-700 font-semibold hover:bg-gray-50 transition-colors"
              >
                View Other Roles
              </Link>
            </div>
          </header>

          <section className="grid lg:grid-cols-2 gap-8">
            <div className="rounded-2xl border border-gray-100 bg-white p-6 md:p-8 shadow-sm">
              <h2 className="text-2xl font-bold mb-4">Responsibilities</h2>
              <ul className="space-y-3">
                {job.responsibilities.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-3 text-gray-700 leading-relaxed">
                    <span className="mt-1 text-green-600">✓</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-6 md:p-8 shadow-sm">
              <h2 className="text-2xl font-bold mb-4">Qualifications</h2>
              <ul className="space-y-3">
                {job.qualifications.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-3 text-gray-700 leading-relaxed">
                    <span className="mt-1 text-green-600">•</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <div id="application-wizard">
            <MotionProvider>
              <ApplicationWizard jobSlug={job.slug} jobTitle={job.title} />
            </MotionProvider>
          </div>
        </div>
      </article>
    </MarketingLayout>
  );
}
