-- PW-301: the domain event an ops job was started for.
ALTER TABLE "ops_jobs" ADD COLUMN "input" JSONB;
