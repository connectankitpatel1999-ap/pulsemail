ALTER TABLE "send_logs"
ADD COLUMN "from_email" TEXT;

UPDATE "send_logs" AS s
SET "from_email" = p."from_email"
FROM "provider_cost_logs" AS p
WHERE s."provider_message_id" = p."message_id"
  AND s."from_email" IS NULL
  AND p."from_email" IS NOT NULL;
