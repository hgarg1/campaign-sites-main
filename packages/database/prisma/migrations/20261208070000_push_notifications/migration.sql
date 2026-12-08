-- MOB-6: push to the mobile app. A push channel preference (on by default), and
-- the tickets of pushes Expo accepted, whose receipts the hygiene sweep reads.
ALTER TABLE "user_notification_settings" ADD COLUMN "push" BOOLEAN NOT NULL DEFAULT true;

-- How a phone's session signed in, so a push goes only where that session is
-- still valid (an account that now requires a passkey ends password sessions).
ALTER TABLE "mobile_devices" ADD COLUMN "signInMethod" TEXT;

CREATE TABLE "push_tickets" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "pushToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_tickets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "push_tickets_createdAt_idx" ON "push_tickets"("createdAt");

ALTER TABLE "push_tickets" ADD CONSTRAINT "push_tickets_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "mobile_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
