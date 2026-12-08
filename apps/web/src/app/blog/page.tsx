import { getPublishedPosts } from '@/lib/public-content';
import { pageMetadata } from '@/lib/seo';
import { BlogIndex } from './blog-index';

const META = {
  title: 'Blog',
  description: 'Strategy, technology and practical guidance for running modern political campaigns online.',
  path: '/blog',
};

/** SEO-40: an empty blog is a thin page, kept out of the index (and the sitemap) until it has something. */
export async function generateMetadata() {
  const posts = await getPublishedPosts();
  return pageMetadata({ ...META, noindex: posts.length === 0 });
}

// Server-rendered so post links are crawlable; refreshed every five minutes.
export const revalidate = 300;

export default async function BlogPage() {
  const posts = await getPublishedPosts();
  return <BlogIndex initialPosts={posts} />;
}
