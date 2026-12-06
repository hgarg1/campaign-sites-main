-- PW-306: notifications for intake processing.
ALTER TYPE "NotificationEventType" ADD VALUE 'INTAKE_SUBMITTED';
ALTER TYPE "NotificationEventType" ADD VALUE 'ORG_ONBOARDING';
