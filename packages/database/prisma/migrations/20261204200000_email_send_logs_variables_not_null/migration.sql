-- The schema has always declared EmailSendLog.variables as required; the table
-- was created with a nullable column. Backfill any nulls, then match the schema.
UPDATE "email_send_logs" SET "variables" = '{}'::jsonb WHERE "variables" IS NULL;
ALTER TABLE "email_send_logs" ALTER COLUMN "variables" SET NOT NULL;
