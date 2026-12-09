import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { DEFAULT_OG_IMAGE, LOGO, SITE_NAME, SITE_URL, breadcrumbLd, jsonLd } from '@/lib/seo';
import remarkGfm from 'remark-gfm';
import { prisma } from '@/lib/database';
import { getPublishedPosts } from '@/lib/public-content';
import { optimizableCover } from '@/lib/cover-images';
import { MarketingLayout } from '../../../components/marketing-layout';
import { authorByName } from '@/content/authors';
import { isDatabaseEnabled } from '../../../lib/runtime-config';

interface BlogPost {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  author: string;
  coverImage: string | null;
  tags: string[];
  publishedAt: Date | null;
  updatedAt?: Date;
}

function normalizeMarkdown(content: string) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const nonEmptyLines = lines.filter((line) => line.trim().length > 0);

  const minIndent = nonEmptyLines.reduce((currentMin, line) => {
    const match = line.match(/^\s*/);
    const indent = match ? match[0].length : 0;
    return Math.min(currentMin, indent);
  }, Number.POSITIVE_INFINITY);

  const dedented =
    minIndent === Number.POSITIVE_INFINITY
      ? lines
      : lines.map((line) => (line.length >= minIndent ? line.slice(minIndent) : line));

  return dedented.join('\n').trim();
}

/**
 * Drop a leading `# Heading` that repeats the post title. The page header
 * already renders the title as the page's one <h1>; seeded posts open with the
 * same line in markdown, which produced a second <h1>.
 */
function stripDuplicateTitle(markdown: string, title: string) {
  const match = markdown.match(/^#\s+(.+)\n*/);
  if (!match) return markdown;
  const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return normalise(match[1]) === normalise(title) ? markdown.slice(match[0].length) : markdown;
}

// Markdown headings sit under the page's <h1>, so a `#` in a post becomes <h2>.
const markdownComponents: Components = {
  h1: ({ node: _node, ...props }) => <h2 {...props} />,
};

type Params = { params: { slug: string } };

/**
 * SEO-30: posts are static pages regenerated hourly (ISR), built ahead for
 * every published post; a post published later is rendered on its first
 * visit. This replaces a per-request read through Redis.
 */
export const revalidate = 3600;

export async function generateStaticParams() {
  return (await getPublishedPosts()).map((p) => ({ slug: p.slug }));
}

/** Shared by generateMetadata and the page, so the post is read once per render. */
const getPost = cache(async (slug: string): Promise<BlogPost | null> => {
  if (!isDatabaseEnabled()) {
    return null;
  }

  return prisma.blogPost.findFirst({
    where: {
      slug,
      published: true,
    },
    select: {
      id: true,
      slug: true,
      title: true,
      excerpt: true,
      content: true,
      author: true,
      coverImage: true,
      tags: true,
      publishedAt: true,
      updatedAt: true,
    },
  });
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const post = await getPost(params.slug);
  if (!post) {
    return { title: 'Post not found', robots: { index: false, follow: true } };
  }

  const path = `/blog/${encodeURIComponent(post.slug)}`;
  const images = post.coverImage ? [{ url: post.coverImage, alt: post.title }] : [DEFAULT_OG_IMAGE];

  return {
    title: post.title,
    description: post.excerpt,
    alternates: { canonical: path },
    openGraph: {
      type: 'article',
      siteName: SITE_NAME,
      locale: 'en_US',
      url: path,
      title: post.title,
      description: post.excerpt,
      publishedTime: post.publishedAt ? new Date(post.publishedAt).toISOString() : undefined,
      authors: [post.author],
      tags: post.tags,
      images,
    },
    twitter: {
      card: 'summary_large_image',
      title: post.title,
      description: post.excerpt,
      images: images.map((image) => image.url),
    },
  };
}

export default async function BlogPostPage({ params }: Params) {
  const post = await getPost(params.slug);

  if (!post) {
    notFound();
  }

  const normalizedContent = stripDuplicateTitle(normalizeMarkdown(post.content), post.title);
  const writer = authorByName(post.author);
  const postUrl = `${SITE_URL}/blog/${encodeURIComponent(post.slug)}`;
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.excerpt,
    url: postUrl,
    mainEntityOfPage: postUrl,
    // SEO-21: an image is required for the article rich result; the post's social card stands in.
    image: [post.coverImage ?? `${SITE_URL}${DEFAULT_OG_IMAGE.url}`],
    ...(post.publishedAt ? { datePublished: new Date(post.publishedAt).toISOString() } : {}),
    ...(post.updatedAt ? { dateModified: new Date(post.updatedAt).toISOString() } : {}),
    // SEO-25: a writer with a bio page is linked to it.
    author: { '@type': 'Person', name: post.author, ...(writer ? { url: `${SITE_URL}/authors/${writer.slug}` } : {}) },
    publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL, logo: LOGO },
    keywords: post.tags.join(', '),
  };
  const readTime = Math.max(
    3,
    Math.ceil(normalizedContent.replace(/[#*`>-]/g, '').split(/\s+/).length / 220)
  );
  const publishedLabel = post.publishedAt
    ? new Date(post.publishedAt).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : 'Unpublished';

  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(structuredData)} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'Blog', path: '/blog' }, { name: post.title, path: `/blog/${encodeURIComponent(post.slug)}` }]))}
      />
      <article className="px-4 sm:px-6 pt-24 md:pt-28 pb-12 md:pb-16 bg-gradient-to-b from-white via-blue-50/20 to-white">
        <div className="max-w-5xl mx-auto">
          <div className="mb-6 md:mb-8">
            <Link
              href="/blog"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-blue-100 bg-white text-sm font-semibold text-blue-600 hover:text-blue-700 hover:shadow-sm transition"
            >
              ← Back to Blog
            </Link>
          </div>

          <header className="rounded-3xl border border-blue-100 bg-white/90 shadow-sm p-6 md:p-10 lg:p-12 mb-8 md:mb-10">
            <div className="mb-6 flex flex-wrap items-center gap-2">
              {post.tags.map((tag) => (
                <span
                  key={tag}
                  className="text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded-full font-medium capitalize"
                >
                  {tag}
                </span>
              ))}
            </div>

            <h1 className="text-3xl md:text-5xl font-bold tracking-tight mb-5 leading-tight">{post.title}</h1>
            <p className="text-base md:text-xl text-gray-600 mb-8 leading-relaxed max-w-3xl">{post.excerpt}</p>

            <div className="flex flex-wrap items-center gap-3 text-sm text-gray-500">
              {writer ? (
                <Link href={`/authors/${writer.slug}`} className="hover:underline">
                  {post.author}
                </Link>
              ) : (
                <span>{post.author}</span>
              )}
              <span>•</span>
              <span>{publishedLabel}</span>
              <span>•</span>
              <span>{readTime} min read</span>
            </div>
          </header>

          {post.coverImage && (
            <div className="rounded-2xl overflow-hidden border border-gray-200 mb-10 md:mb-14 shadow-sm">
              {optimizableCover(post.coverImage) ? (
                <Image
                  src={post.coverImage}
                  alt={post.title}
                  width={1200}
                  height={600}
                  priority
                  sizes="(min-width: 1024px) 960px, 100vw"
                  className="w-full h-auto object-cover"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- a host next.config.js does not allow
                <img src={post.coverImage} alt={post.title} className="w-full h-auto object-cover" />
              )}
            </div>
          )}

          <div className="rounded-3xl border border-gray-100 bg-white px-6 py-8 md:px-10 md:py-12 shadow-sm">
            <div className="max-w-3xl mx-auto">
              <div className="sticky top-20 md:top-24 z-20 mb-8 md:mb-10">
                <div className="w-fit mx-auto rounded-full border border-blue-100 bg-white/95 backdrop-blur px-4 py-2 text-xs md:text-sm text-gray-600 shadow-sm">
                  <span className="font-semibold text-gray-800">{post.author}</span>
                  <span className="mx-2">•</span>
                  <span>{publishedLabel}</span>
                  <span className="mx-2">•</span>
                  <span>{readTime} min read</span>
                </div>
              </div>
              <div className="h-px bg-gradient-to-r from-transparent via-gray-200 to-transparent mb-8 md:mb-10" />
              <div className="prose prose-gray md:prose-lg max-w-none prose-headings:font-bold prose-headings:tracking-tight prose-headings:text-gray-900 prose-h2:mt-14 prose-h2:mb-5 prose-h3:mt-10 prose-h3:mb-4 prose-p:text-[1.04rem] prose-p:leading-[1.95] prose-p:my-6 prose-li:my-1 prose-ul:my-6 prose-ol:my-6 prose-blockquote:border-blue-200 prose-blockquote:text-gray-700 prose-strong:text-gray-900 prose-code:text-purple-700 prose-a:text-blue-600 hover:prose-a:text-blue-700">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                  {normalizedContent}
                </ReactMarkdown>
              </div>
            </div>
          </div>
        </div>
      </article>
    </MarketingLayout>
  );
}
