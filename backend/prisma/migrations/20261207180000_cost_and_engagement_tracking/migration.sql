ALTER TABLE "send_logs"
ADD COLUMN "provider_bulk_id" TEXT,
ADD COLUMN "cost" DOUBLE PRECISION,
ADD COLUMN "currency" TEXT,
ADD COLUMN "delivered_at" TIMESTAMP(3);

CREATE INDEX "send_logs_provider_bulk_id_idx" ON "send_logs"("provider_bulk_id");

ALTER TABLE "webhook_events"
ADD COLUMN "campaign_id" TEXT,
ADD COLUMN "external_event_key" TEXT,
ADD COLUMN "cost" DOUBLE PRECISION,
ADD COLUMN "currency" TEXT,
ADD COLUMN "event_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "webhook_events_external_event_key_key" ON "webhook_events"("external_event_key");
CREATE INDEX "webhook_events_campaign_id_event_type_created_at_idx" ON "webhook_events"("campaign_id", "event_type", "created_at");

CREATE TABLE "provider_cost_logs" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "message_id" TEXT NOT NULL,
  "bulk_id" TEXT,
  "recipient_email" TEXT NOT NULL,
  "from_email" TEXT,
  "status_group" TEXT,
  "status_name" TEXT,
  "error_name" TEXT,
  "error_description" TEXT,
  "cost" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "message_count" INTEGER NOT NULL DEFAULT 1,
  "sent_at" TIMESTAMP(3),
  "done_at" TIMESTAMP(3),
  "campaign_id" TEXT,
  "raw_payload" JSONB NOT NULL,
  "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "provider_cost_logs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "provider_cost_logs_message_id_key" ON "provider_cost_logs"("message_id");
CREATE INDEX "provider_cost_logs_bulk_id_idx" ON "provider_cost_logs"("bulk_id");
CREATE INDEX "provider_cost_logs_recipient_email_idx" ON "provider_cost_logs"("recipient_email");
CREATE INDEX "provider_cost_logs_campaign_id_idx" ON "provider_cost_logs"("campaign_id");
CREATE INDEX "provider_cost_logs_sent_at_idx" ON "provider_cost_logs"("sent_at");
