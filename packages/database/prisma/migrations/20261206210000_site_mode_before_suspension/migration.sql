-- PW-302: the mode a site returns to when its org is reactivated.
ALTER TABLE "websites" ADD COLUMN "modeBeforeSuspension" "SiteMode";
