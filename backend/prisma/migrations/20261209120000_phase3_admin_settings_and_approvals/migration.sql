-- AlterEnum
ALTER TYPE "AutomationStatus" ADD VALUE IF NOT EXISTS 'PENDING_APPROVAL' AFTER 'AWAITING_APPROVAL';

-- AlterTable
ALTER TABLE "automation_runs"
ADD COLUMN IF NOT EXISTS "approval_requested_at" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "approval_requested_by_id" TEXT,
ADD COLUMN IF NOT EXISTS "approval_note" TEXT,
ADD COLUMN IF NOT EXISTS "rejected_at" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "rejected_by_id" TEXT,
ADD COLUMN IF NOT EXISTS "rejection_reason" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "system_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL DEFAULT '',
    "encrypted" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT NOT NULL DEFAULT 'general',
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "brand_themes" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "primary_color" TEXT NOT NULL,
    "accent_color" TEXT NOT NULL,
    "background_color" TEXT NOT NULL,
    "surface_color" TEXT NOT NULL,
    "text_color" TEXT NOT NULL,
    "is_dark" BOOLEAN NOT NULL DEFAULT false,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_built_in" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "brand_themes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "system_settings_category_idx" ON "system_settings"("category");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "brand_themes_slug_key" ON "brand_themes"("slug");
