CREATE TABLE "stored_attachments" (
    "id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,
    "source_type" TEXT NOT NULL DEFAULT 'upload',
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_attachments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stored_attachments_created_at_idx" ON "stored_attachments"("created_at");

ALTER TABLE "stored_attachments" ADD CONSTRAINT "stored_attachments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
