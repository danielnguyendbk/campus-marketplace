-- Rollback Migration 0004: Gán người mua cho tin SELL khi đánh dấu đã bán

BEGIN;

DROP INDEX IF EXISTS "idx_posts_buyer_id_sold";
ALTER TABLE "posts" DROP CONSTRAINT IF EXISTS "chk_posts_buyer_only_when_sold";
ALTER TABLE "posts" DROP CONSTRAINT IF EXISTS "chk_posts_buyer_not_owner";
ALTER TABLE "posts" DROP CONSTRAINT IF EXISTS "fk_posts_buyer_id";
ALTER TABLE "posts" DROP COLUMN IF EXISTS "buyer_id";

COMMIT;
