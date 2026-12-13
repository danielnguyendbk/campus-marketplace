import { Client } from 'pg';
import * as bcrypt from 'bcryptjs';
import * as fs from 'fs';
import * as path from 'path';
import { getSslConfig } from '../config/database.config';

const FORBIDDEN_SHARED_PROJECT_REF = 'ybguidivvmgwxspowkor';

// Minimal valid 1x1 PNG (transparent pixel) for synthetic UAT sample images.
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export const UAT_FIXTURE_IDS = {
  adminId: 'a1000000-0000-4000-8000-000000000001',
  sellerId: 'b1000000-0000-4000-8000-000000000001',
  buyerId: 'b1000000-0000-4000-8000-000000000002',
  pendingE1E2UserId: 'b1000000-0000-4000-8000-000000000003',
  rejectedUserId: 'b1000000-0000-4000-8000-000000000004',
  evidenceE1Id: 'd1000000-0000-4000-8000-000000000001',
  evidenceE2Id: 'd1000000-0000-4000-8000-000000000002',
  evidenceRejectedId: 'd1000000-0000-4000-8000-000000000003',
  sellActivePostId: 'e1000000-0000-4000-8000-000000000001',
  sellHiddenPostId: 'e1000000-0000-4000-8000-000000000002',
  buyActivePostId: 'e1000000-0000-4000-8000-000000000003',
} as const;

function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf-8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function ensureSamplePngFile(targetPath: string) {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  if (!fs.existsSync(targetPath)) {
    await fs.promises.writeFile(targetPath, Buffer.from(SAMPLE_PNG_BASE64, 'base64'));
  }
}

async function main() {
  // Prefer dedicated UAT env files; never silently fall back to production .env without explicit opt-in.
  loadEnvFile(path.resolve(__dirname, '../../../../.env.uat.local'));
  loadEnvFile(path.resolve(__dirname, '../../../.env.uat.local'));
  loadEnvFile(path.resolve(__dirname, '../../.env.uat.local'));

  const connectionString =
    process.env.UAT_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();

  if (!connectionString) {
    console.error('Missing UAT_DATABASE_URL (or DATABASE_URL in .env.uat.local).');
    process.exit(1);
  }

  if (connectionString.includes(FORBIDDEN_SHARED_PROJECT_REF)) {
    console.error(
      `REFUSED: Detected shared main Supabase project (${FORBIDDEN_SHARED_PROJECT_REF}). Aborting UAT bootstrap!`,
    );
    process.exit(1);
  }

  if (process.env.CONFIRM_UAT_BOOTSTRAP !== 'true') {
    console.error(
      'REFUSED: Set CONFIRM_UAT_BOOTSTRAP=true explicitly before running UAT schema & synthetic data seed.',
    );
    process.exit(1);
  }

  const maskedUrl = connectionString.replace(/(:[^:@/]+)(@)/, ':****$2');
  console.log(`Connecting to isolated UAT DB: ${maskedUrl}`);

  const ssl = getSslConfig(connectionString);
  const client = new Client({ connectionString, ssl, connectionTimeoutMillis: 15000 });
  await client.connect();

  try {
    const repoRoot = path.resolve(__dirname, '../../../..');
    const tablesCheck = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = 'users'
       ) AS "exists";`,
    );

    if (!tablesCheck.rows[0]?.exists) {
      console.log('Applying baseline schema: database/baseline/schema_v1.2.sql ...');
      const baselineSql = fs.readFileSync(
        path.join(repoRoot, 'database/baseline/schema_v1.2.sql'),
        'utf-8',
      );
      await client.query(baselineSql);
      console.log('Baseline schema v1.2 applied.');
    } else {
      console.log('Baseline tables already exist; skipping schema_v1.2.sql.');
    }

    console.log('Applying migration: database/migrations/0001_dbml_review_fixes.sql ...');
    const migration0001 = fs.readFileSync(
      path.join(repoRoot, 'database/migrations/0001_dbml_review_fixes.sql'),
      'utf-8',
    );
    await client.query(migration0001);

    await client.query(`
      CREATE TABLE IF NOT EXISTS "_migrations" (
        "id" SERIAL PRIMARY KEY,
        "name" VARCHAR(255) NOT NULL UNIQUE,
        "applied_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `INSERT INTO "_migrations" ("name") VALUES ('0001_dbml_review_fixes.sql') ON CONFLICT ("name") DO NOTHING;`,
    );

    console.log('Seeding categories: database/seeds/01_categories_seed.sql ...');
    const categoriesSql = fs.readFileSync(
      path.join(repoRoot, 'database/seeds/01_categories_seed.sql'),
      'utf-8',
    );
    await client.query(categoriesSql);

    const adminPassword = process.env.UAT_ADMIN_PASSWORD?.trim() || 'UatAdmin@2026!';
    const userPassword = process.env.UAT_USER_PASSWORD?.trim() || 'UatUser@2026!';
    const saltRounds = Number(process.env.BCRYPT_SALT_ROUNDS) || 10;
    const [adminHash, userHash] = await Promise.all([
      bcrypt.hash(adminPassword, saltRounds),
      bcrypt.hash(userPassword, saltRounds),
    ]);

    const privateStorageDir = path.resolve(
      repoRoot,
      'apps/backend',
      process.env.STORAGE_LOCAL_DIR?.trim() || 'storage/uat-private',
    );
    const publicUploadsDir = path.resolve(
      repoRoot,
      'apps/backend',
      process.env.UPLOADS_LOCAL_DIR?.trim() || 'uploads-uat',
    );

    const e1Ref = `evidence/${UAT_FIXTURE_IDS.pendingE1E2UserId}/uat-e1-old.png`;
    const e2Ref = `evidence/${UAT_FIXTURE_IDS.pendingE1E2UserId}/uat-e2-new.png`;
    const rejRef = `evidence/${UAT_FIXTURE_IDS.rejectedUserId}/uat-rejected.png`;
    const postImgKey = `posts/${UAT_FIXTURE_IDS.sellActivePostId}/0-sample.png`;

    await Promise.all([
      ensureSamplePngFile(path.join(privateStorageDir, e1Ref)),
      ensureSamplePngFile(path.join(privateStorageDir, e2Ref)),
      ensureSamplePngFile(path.join(privateStorageDir, rejRef)),
      ensureSamplePngFile(path.join(publicUploadsDir, postImgKey)),
    ]);

    await client.query('BEGIN');
    try {
      const users = [
        {
          id: UAT_FIXTURE_IDS.adminId,
          email: 'admin.uat@ptithcm.edu.vn',
          hash: adminHash,
          name: 'Admin UAT Hệ thống',
          phone: null,
          role: 'ADMIN',
          status: 'APPROVED',
          school: 'Học viện Công nghệ Bưu chính Viễn thông',
          code: null,
          province: 'Hồ Chí Minh',
        },
        {
          id: UAT_FIXTURE_IDS.sellerId,
          email: 'seller.uat@ptit.edu.vn',
          hash: userHash,
          name: 'Sinh viên Bán UAT',
          phone: '0901234001',
          role: 'USER',
          status: 'APPROVED',
          school: 'Học viện Công nghệ Bưu chính Viễn thông',
          code: 'B21DCCN101',
          province: 'Hà Nội',
        },
        {
          id: UAT_FIXTURE_IDS.buyerId,
          email: 'buyer.uat@ptit.edu.vn',
          hash: userHash,
          name: 'Sinh viên Mua UAT',
          phone: '0901234002',
          role: 'USER',
          status: 'APPROVED',
          school: 'Học viện Công nghệ Bưu chính Viễn thông',
          code: 'B21DCCN102',
          province: 'Hà Nội',
        },
        {
          id: UAT_FIXTURE_IDS.pendingE1E2UserId,
          email: 'retest.e1e2@ptit.edu.vn',
          hash: userHash,
          name: 'Sinh viên Chờ Duyệt E1/E2',
          phone: '0901234003',
          role: 'USER',
          status: 'PENDING',
          school: 'Học viện Công nghệ Bưu chính Viễn thông',
          code: 'N23DCCN901',
          province: 'Hồ Chí Minh',
        },
        {
          id: UAT_FIXTURE_IDS.rejectedUserId,
          email: 'rejected.uat@ptit.edu.vn',
          hash: userHash,
          name: 'Sinh viên Bị Từ Chối UAT',
          phone: '0901234004',
          role: 'USER',
          status: 'REJECTED',
          school: 'Học viện Công nghệ Bưu chính Viễn thông',
          code: 'N23DCCN902',
          province: 'Đà Nẵng',
        },
      ];

      const resolvedUserIds = new Map<string, string>();
      for (const u of users) {
        const res = await client.query<{ id: string }>(
          `INSERT INTO "users" (
             "id", "school_email", "password_hash", "display_name", "phone_number",
             "role", "verification_status", "school", "student_code", "province", "reputation_score"
           )
           VALUES ($1, $2, $3, $4, $5, $6::user_role, $7::verification_status, $8, $9, $10, 5.0)
           ON CONFLICT ("school_email") DO UPDATE SET
             "password_hash" = EXCLUDED."password_hash",
             "display_name" = EXCLUDED."display_name",
             "phone_number" = EXCLUDED."phone_number",
             "role" = EXCLUDED."role",
             "verification_status" = EXCLUDED."verification_status",
             "school" = EXCLUDED."school",
             "student_code" = EXCLUDED."student_code",
             "province" = EXCLUDED."province",
             "deleted_at" = NULL
           RETURNING "id";`,
          [u.id, u.email, u.hash, u.name, u.phone, u.role, u.status, u.school, u.code, u.province],
        );
        resolvedUserIds.set(u.id, res.rows[0].id);
      }

      const adminUid = resolvedUserIds.get(UAT_FIXTURE_IDS.adminId)!;
      const sellerUid = resolvedUserIds.get(UAT_FIXTURE_IDS.sellerId)!;
      const buyerUid = resolvedUserIds.get(UAT_FIXTURE_IDS.buyerId)!;
      const pendingUid = resolvedUserIds.get(UAT_FIXTURE_IDS.pendingE1E2UserId)!;
      const rejectedUid = resolvedUserIds.get(UAT_FIXTURE_IDS.rejectedUserId)!;

      // GAP-11 Retest Evidences: E1 (older) + E2 (newer) both unreviewed under PENDING user
      await client.query(
        `INSERT INTO "student_evidences" ("id", "user_id", "card_image_ref", "submitted_at", "reviewed_by", "reviewed_at", "reason")
         VALUES
           ($1, $4, $5, NOW() - INTERVAL '2 days', NULL, NULL, NULL),
           ($2, $4, $6, NOW() - INTERVAL '1 hour', NULL, NULL, NULL),
           ($3, $7, $8, NOW() - INTERVAL '1 day', $9, NOW() - INTERVAL '12 hours', 'Ảnh thẻ bị mờ thông tin MSSV.')
         ON CONFLICT ("id") DO UPDATE SET
           "user_id" = EXCLUDED."user_id",
           "card_image_ref" = EXCLUDED."card_image_ref",
           "submitted_at" = EXCLUDED."submitted_at",
           "reviewed_by" = EXCLUDED."reviewed_by",
           "reviewed_at" = EXCLUDED."reviewed_at",
           "reason" = EXCLUDED."reason";`,
        [
          UAT_FIXTURE_IDS.evidenceE1Id,
          UAT_FIXTURE_IDS.evidenceE2Id,
          UAT_FIXTURE_IDS.evidenceRejectedId,
          pendingUid,
          e1Ref,
          e2Ref,
          rejectedUid,
          rejRef,
          adminUid,
        ],
      );

      // Sample UAT Posts
      await client.query(
        `INSERT INTO "posts" ("id", "owner_id", "post_type", "title", "description", "category_id", "province", "status")
         VALUES
           ($1, $4, 'SELL', 'Giáo trình Cấu trúc dữ liệu & Giải thuật PTIT (UAT)', 'Sách còn mới 95%, không viết vẽ bậy. Dữ liệu test UAT.', 'TEXTBOOK', 'Hà Nội', 'ACTIVE'),
           ($2, $4, 'SELL', 'Bàn phím cơ Keychron K2 (UAT Hidden)', 'Đang ẩn để test chuyển trạng thái và sửa tin.', 'ELECTRONICS', 'Hồ Chí Minh', 'HIDDEN'),
           ($3, $5, 'BUY_REQUEST', 'Cần mua máy tính Casio fx-580VN X (UAT)', 'Tìm mua lại máy còn dùng tốt phục vụ thi cuối kỳ.', 'APPLIANCES', 'Hà Nội', 'ACTIVE')
         ON CONFLICT ("id") DO NOTHING;`,
        [
          UAT_FIXTURE_IDS.sellActivePostId,
          UAT_FIXTURE_IDS.sellHiddenPostId,
          UAT_FIXTURE_IDS.buyActivePostId,
          sellerUid,
          buyerUid,
        ],
      );

      await client.query(
        `INSERT INTO "sell_details" ("post_id", "price", "condition", "allow_phone_reveal")
         VALUES
           ($1, 65000, 'Còn mới 95%', true),
           ($2, 850000, 'Đã qua sử dụng', false)
         ON CONFLICT ("post_id") DO NOTHING;`,
        [UAT_FIXTURE_IDS.sellActivePostId, UAT_FIXTURE_IDS.sellHiddenPostId],
      );

      await client.query(
        `INSERT INTO "buy_request_details" ("post_id", "budget_min", "budget_max")
         VALUES ($1, 250000, 400000)
         ON CONFLICT ("post_id") DO NOTHING;`,
        [UAT_FIXTURE_IDS.buyActivePostId],
      );

      await client.query(
        `INSERT INTO "post_images" ("post_id", "storage_key", "sort_order")
         SELECT $1::uuid, $2, 0
         WHERE NOT EXISTS (SELECT 1 FROM "post_images" WHERE "post_id" = $1::uuid);`,
        [UAT_FIXTURE_IDS.sellActivePostId, postImgKey],
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }

    console.log('UAT schema, migrations, categories, and synthetic test fixtures are ready.');
    console.log(JSON.stringify({ UAT_FIXTURE_IDS, privateStorageDir, publicUploadsDir }, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('UAT bootstrap failed:', err);
  process.exit(1);
});
