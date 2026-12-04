import { getPublishedPosts } from '@/lib/public-content';
import { pageMetadata } from '@/lib/seo';
import { BlogIndex } from './blog-index';

export const metadata = pageMetadata({
  title: 'Blog',
  description: 'Strategy, technology and practical guidance for running modern political campaigns online.',
  path: '/blog',
});

// Server-rendered so post links are crawlable; refreshed every five minutes.
export const revalidate = 300;

export default async function BlogPage() {
  const posts = await getPublishedPosts();
  return <BlogIndex initialPosts={posts} />;
}
