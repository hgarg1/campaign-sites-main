-- ADD-4: releases made by a build run say so; the rest were made from the editor's draft.
-- Its own migration, so the table scan holds row locks only, not the ALTER's lock.
UPDATE "site_releases" SET "origin" = 'RUN' WHERE "runId" IS NOT NULL AND "origin" = 'EDITOR';
