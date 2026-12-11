-- BILL-12: Stripe events that need a platform admin (a second live subscription, a refund, a dispute, an unknown price).
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'BILLING_ALERT';
