-- SEO-40: the four blog posts and five job openings on campaign-sites.com were
-- the seed data from prisma/seed.ts (invented authors, backdated dates, jobs
-- nobody is hiring for). Unpublish them; nothing is deleted. To bring one back:
--   UPDATE "blog_posts" SET "published" = true WHERE "slug" = '...';
--   UPDATE "job_openings" SET "active" = true WHERE "slug" = '...';
-- Idempotent.
UPDATE "blog_posts" SET "published" = false
WHERE "slug" IN (
  'launching-campaigns-faster',
  'why-security-matters-campaigns',
  'accessibility-is-not-optional',
  'integrations-transform-fundraising'
) AND "author" IN ('Sarah Chen', 'Alex Martinez', 'Morgan Klein', 'Jamie Liu');

UPDATE "job_openings" SET "active" = false
WHERE "slug" IN (
  'customer-success-manager',
  'security-engineer',
  'product-manager',
  'senior-fullstack-engineer',
  'devops-engineer'
) AND "createdAt" < TIMESTAMP '2026-03-05 00:00:00';
