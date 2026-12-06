-- PW-304: a custom domain went live, or has a problem.
ALTER TYPE "NotificationEventType" ADD VALUE 'WEBSITE_DOMAIN_LIVE';
ALTER TYPE "NotificationEventType" ADD VALUE 'WEBSITE_DOMAIN_PROBLEM';
