-- MOB-8: the mobile app's builds and store submissions, as Expo's webhooks
-- report them. Expo documents no API to list builds, so these rows are the
-- history the Mobile App Operations page shows.
CREATE TABLE "mobile_builds" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "profile" TEXT,
    "distribution" TEXT,
    "appVersion" TEXT,
    "buildNumber" TEXT,
    "runtimeVersion" TEXT,
    "channel" TEXT,
    "gitCommitHash" TEXT,
    "gitCommitMessage" TEXT,
    "detailsUrl" TEXT,
    "artifactUrl" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "expoCreatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "expoUpdatedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobile_builds_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mobile_builds_expoCreatedAt_idx" ON "mobile_builds"("expoCreatedAt");
CREATE INDEX "mobile_builds_platform_profile_expoCreatedAt_idx" ON "mobile_builds"("platform", "profile", "expoCreatedAt");

CREATE TABLE "mobile_submissions" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "buildId" TEXT,
    "detailsUrl" TEXT,
    "logsUrl" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "expoCreatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "expoUpdatedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobile_submissions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mobile_submissions_expoCreatedAt_idx" ON "mobile_submissions"("expoCreatedAt");
CREATE INDEX "mobile_submissions_platform_expoCreatedAt_idx" ON "mobile_submissions"("platform", "expoCreatedAt");
