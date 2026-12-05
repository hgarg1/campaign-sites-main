-- Contact addresses moved from campaignsites.com (not ours) to campaign-sites.com.
-- Seeded job openings link to jobs@; rewrite any that still use the old domain.
UPDATE "job_openings"
SET "applyUrl" = REPLACE("applyUrl", '@campaignsites.com', '@campaign-sites.com'),
    "updatedAt" = NOW()
WHERE "applyUrl" LIKE '%@campaignsites.com%';
