-- ADD-17: a site addition may ask for a new page: { title, navLabel, inMenu, intro }.
ALTER TABLE "addition_requests" ADD COLUMN "newPage" JSONB;
