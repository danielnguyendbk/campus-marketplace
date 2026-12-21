-- Migration 0004: Gán người mua cho tin SELL khi đánh dấu đã bán
-- Description: Thêm posts.buyer_id (nullable) để người bán chọn người mua trong số người đã chat
-- hoặc xem số điện thoại. Người mua được gán vẫn xem được tin SOLD và gửi báo cáo.

BEGIN;

ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "buyer_id" uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_posts_buyer_id') THEN
    ALTER TABLE "posts"
      ADD CONSTRAINT "fk_posts_buyer_id"
      FOREIGN KEY ("buyer_id") REFERENCES "users" ("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_posts_buyer_not_owner') THEN
    ALTER TABLE "posts"
      ADD CONSTRAINT "chk_posts_buyer_not_owner"
      CHECK ("buyer_id" IS NULL OR "buyer_id" <> "owner_id");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_posts_buyer_only_when_sold') THEN
    ALTER TABLE "posts"
      ADD CONSTRAINT "chk_posts_buyer_only_when_sold"
      CHECK ("buyer_id" IS NULL OR ("status" = 'SOLD' AND "post_type" = 'SELL'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_posts_buyer_id_sold"
  ON "posts" ("buyer_id", "ended_at" DESC)
  WHERE "buyer_id" IS NOT NULL;

COMMENT ON COLUMN "posts"."buyer_id" IS 'Người mua do seller chọn khi đánh dấu SOLD; NULL nếu bán ngoài hệ thống';

COMMIT;
