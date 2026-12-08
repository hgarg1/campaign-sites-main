-- An org given an owner while it had no parent (the co-owners panel, or a
-- governance ADD_PARENT) got the ownership row and the ancestry, but not
-- organizations."parentId", which the trees, policy inheritance and the status
-- cascade read. Each such org takes its primary owner, else its earliest active
-- one, as its parent. Data only; nothing else changes.
UPDATE "organizations" AS o
SET "parentId" = own."parentOrgId"
FROM (
  SELECT DISTINCT ON ("childOrgId") "childOrgId", "parentOrgId"
  FROM "organization_ownerships"
  WHERE "status" = 'ACTIVE'
  ORDER BY "childOrgId", "isPrimary" DESC, "addedAt" ASC
) AS own
WHERE own."childOrgId" = o."id"
  AND o."parentId" IS NULL;
