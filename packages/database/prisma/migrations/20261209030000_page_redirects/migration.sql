-- SEO-44: renamed page addresses redirect to where the page lives now.
CREATE TABLE "page_redirects" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "fromPath" TEXT NOT NULL,
    "toPath" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "page_redirects_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "page_redirects_websiteId_fromPath_key" ON "page_redirects"("websiteId", "fromPath");

ALTER TABLE "page_redirects" ADD CONSTRAINT "page_redirects_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
