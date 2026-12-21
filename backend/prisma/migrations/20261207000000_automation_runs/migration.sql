-- CreateEnum
CREATE TYPE "AutomationStatus" AS ENUM ('RUNNING', 'AWAITING_APPROVAL', 'DISPATCHING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "automation_runs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "AutomationStatus" NOT NULL DEFAULT 'RUNNING',
    "current_step" TEXT NOT NULL,
    "completed_steps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "input_payload" JSONB NOT NULL,
    "steps_state" JSONB NOT NULL DEFAULT '[]',
    "list_id" TEXT,
    "template_id" TEXT,
    "campaign_id" TEXT,
    "preview_data" JSONB,
    "summary_data" JSONB,
    "last_error" TEXT,
    "approved_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_runs_status_created_at_idx" ON "automation_runs"("status", "created_at");

-- CreateIndex
CREATE INDEX "automation_runs_created_by_id_created_at_idx" ON "automation_runs"("created_by_id", "created_at");

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
