-- Accounts made through the get-started form chose their own password, but
-- were created with "passwordChangedAt" null, which means "still on a
-- temporary password": they were sent to change it after logging in, and the
-- change-password API let them change it without the current one.
--
-- The get-started form creates the account and its first intake in one
-- transaction, so an intake made within a minute of the account marks a
-- self-signup. Accounts given a temporary password by an admin are left alone.

UPDATE "users" u
SET "passwordChangedAt" = u."createdAt"
WHERE u."passwordChangedAt" IS NULL
  AND EXISTS (
    SELECT 1 FROM "get_started_intakes" i
    WHERE i."userId" = u.id
      AND i."createdAt" >= u."createdAt"
      AND i."createdAt" < u."createdAt" + INTERVAL '1 minute'
  );
