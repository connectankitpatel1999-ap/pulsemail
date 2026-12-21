ALTER TABLE "templates" ADD COLUMN "preheader" TEXT;
ALTER TABLE "templates" ADD COLUMN "attachments" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "campaigns" ADD COLUMN "attachments" JSONB NOT NULL DEFAULT '[]';
