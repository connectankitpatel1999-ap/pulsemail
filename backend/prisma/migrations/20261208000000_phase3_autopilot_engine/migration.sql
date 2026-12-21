-- CreateEnum
CREATE TYPE "SequenceStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SequenceStepType" AS ENUM ('EMAIL', 'WAIT');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'REPLIED', 'BOUNCED', 'UNSUBSCRIBED', 'COMPLAINED', 'PAUSED', 'STOPPED');

-- CreateEnum
CREATE TYPE "ReplyClassification" AS ENUM ('POSITIVE', 'OOO', 'UNSUBSCRIBE', 'NEUTRAL');

-- CreateEnum
CREATE TYPE "WarmupStatus" AS ENUM ('ACTIVE', 'PAUSED', 'COMPLETED', 'STOPPED_BY_BREAKER');

-- CreateEnum
CREATE TYPE "VerificationJobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "sequences" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "SequenceStatus" NOT NULL DEFAULT 'DRAFT',
    "list_id" TEXT,
    "track_replies" BOOLEAN NOT NULL DEFAULT true,
    "paused_reason" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sequence_steps" (
    "id" TEXT NOT NULL,
    "sequence_id" TEXT NOT NULL,
    "step_order" INTEGER NOT NULL,
    "type" "SequenceStepType" NOT NULL,
    "template_id" TEXT,
    "wait_hours" INTEGER NOT NULL DEFAULT 24,
    "business_days_only" BOOLEAN NOT NULL DEFAULT true,
    "subject_override" TEXT,
    "reply_in_thread" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sequence_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sequence_enrollments" (
    "id" TEXT NOT NULL,
    "sequence_id" TEXT NOT NULL,
    "contact_id" TEXT,
    "recipient_email" TEXT NOT NULL,
    "current_step_order" INTEGER NOT NULL DEFAULT 1,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "stop_reason" TEXT,
    "next_run_at" TIMESTAMP(3),
    "last_message_id" TEXT,
    "thread_message_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "thread_subject" TEXT,
    "pending_job_id" TEXT,
    "completed_at" TIMESTAMP(3),
    "stopped_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sequence_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbound_replies" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "from_email" TEXT NOT NULL,
    "to_email" TEXT,
    "subject" TEXT NOT NULL,
    "text_body" TEXT NOT NULL,
    "html_body" TEXT,
    "message_id" TEXT,
    "in_reply_to" TEXT,
    "references_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "classification" "ReplyClassification" NOT NULL DEFAULT 'NEUTRAL',
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "matched_send_log_id" TEXT,
    "matched_campaign_id" TEXT,
    "enrollment_id" TEXT,
    "suppressed" BOOLEAN NOT NULL DEFAULT false,
    "alerted" BOOLEAN NOT NULL DEFAULT false,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbound_replies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warmup_plans" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "WarmupStatus" NOT NULL DEFAULT 'ACTIVE',
    "list_id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "daily_schedule" INTEGER[] DEFAULT ARRAY[50, 100, 200, 400]::INTEGER[],
    "current_day" INTEGER NOT NULL DEFAULT 1,
    "daily_sent_today" INTEGER NOT NULL DEFAULT 0,
    "last_slice_date" TEXT,
    "cursor_contact_id" TEXT,
    "segment_order" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "paused_by_breaker" BOOLEAN NOT NULL DEFAULT false,
    "breaker_reason" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warmup_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "circuit_breaker_state" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "tripped" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "bounce_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "complaint_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "provider_balance" DOUBLE PRECISION,
    "bounce_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.02,
    "complaint_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.001,
    "min_balance_threshold" DOUBLE PRECISION NOT NULL DEFAULT 100,
    "window_hours" INTEGER NOT NULL DEFAULT 24,
    "tripped_at" TIMESTAMP(3),
    "resumed_at" TIMESTAMP(3),
    "resumed_by_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "circuit_breaker_state_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_batches" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "VerificationJobStatus" NOT NULL DEFAULT 'PENDING',
    "eligible_list_id" TEXT,
    "quarantine_list_id" TEXT,
    "total_count" INTEGER NOT NULL DEFAULT 0,
    "verified_valid_count" INTEGER NOT NULL DEFAULT 0,
    "risky_count" INTEGER NOT NULL DEFAULT 0,
    "invalid_count" INTEGER NOT NULL DEFAULT 0,
    "external_provider" TEXT,
    "results" JSONB NOT NULL DEFAULT '[]',
    "last_error" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sequences_status_created_at_idx" ON "sequences"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sequence_steps_sequence_id_step_order_key" ON "sequence_steps"("sequence_id", "step_order");

-- CreateIndex
CREATE INDEX "sequence_steps_sequence_id_step_order_idx" ON "sequence_steps"("sequence_id", "step_order");

-- CreateIndex
CREATE UNIQUE INDEX "sequence_enrollments_sequence_id_recipient_email_key" ON "sequence_enrollments"("sequence_id", "recipient_email");

-- CreateIndex
CREATE INDEX "sequence_enrollments_status_next_run_at_idx" ON "sequence_enrollments"("status", "next_run_at");

-- CreateIndex
CREATE INDEX "sequence_enrollments_recipient_email_idx" ON "sequence_enrollments"("recipient_email");

-- CreateIndex
CREATE UNIQUE INDEX "inbound_replies_message_id_key" ON "inbound_replies"("message_id");

-- CreateIndex
CREATE INDEX "inbound_replies_from_email_received_at_idx" ON "inbound_replies"("from_email", "received_at");

-- CreateIndex
CREATE INDEX "inbound_replies_classification_received_at_idx" ON "inbound_replies"("classification", "received_at");

-- CreateIndex
CREATE INDEX "inbound_replies_in_reply_to_idx" ON "inbound_replies"("in_reply_to");

-- CreateIndex
CREATE INDEX "warmup_plans_status_last_slice_date_idx" ON "warmup_plans"("status", "last_slice_date");

-- CreateIndex
CREATE INDEX "verification_batches_status_created_at_idx" ON "verification_batches"("status", "created_at");

-- AddForeignKey
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "recipient_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_sequence_id_fkey" FOREIGN KEY ("sequence_id") REFERENCES "sequences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequence_enrollments" ADD CONSTRAINT "sequence_enrollments_sequence_id_fkey" FOREIGN KEY ("sequence_id") REFERENCES "sequences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequence_enrollments" ADD CONSTRAINT "sequence_enrollments_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_replies" ADD CONSTRAINT "inbound_replies_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "sequence_enrollments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warmup_plans" ADD CONSTRAINT "warmup_plans_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "recipient_lists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warmup_plans" ADD CONSTRAINT "warmup_plans_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warmup_plans" ADD CONSTRAINT "warmup_plans_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_batches" ADD CONSTRAINT "verification_batches_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
