import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { BaseRepository } from '../../../database/base.repository';
import { PostgresService } from '../../../database/postgres.service';
import { VerificationStatus } from '../../auth/auth.types';
import { PostStatus, PostType } from '../posts.types';

export interface PostRow {
  id: string;
  owner_id: string;
  post_type: PostType;
  title: string;
  description: string;
  category_id: string;
  province: string;
  status: PostStatus;
  close_reason: string | null;
  ended_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  buyer_id?: string | null;
}

export interface SellDetailRow {
  post_id: string;
  price: string | number;
  condition: string;
  allow_phone_reveal: boolean;
}

export interface BuyRequestDetailRow {
  post_id: string;
  budget_min: string | number;
  budget_max: string | number;
}

export interface PostImageRow {
  id: string;
  post_id: string;
  storage_key: string;
  sort_order: number;
}

export interface PostDetailRow extends PostRow {
  owner_display_name: string;
  owner_verification_status: VerificationStatus;
  owner_reputation_score: string | number;
  owner_province: string | null;
  price: string | number | null;
  condition: string | null;
  allow_phone_reveal: boolean | null;
  budget_min: string | number | null;
  budget_max: string | number | null;
  buyer_display_name?: string | null;
}

export interface BuyerCandidateRow {
  user_id: string;
  display_name: string;
  has_chat: boolean;
  has_phone_reveal: boolean;
  last_interaction_at: Date | string;
}

export interface PostSummaryRow {
  id: string;
  post_type: PostType;
  title: string;
  category_id: string;
  province: string;
  status: PostStatus;
  price: string | number | null;
  budget_min: string | number | null;
  budget_max: string | number | null;
  thumbnail_storage_key: string | null;
  created_at: Date | string;
}

export interface SearchPostSummaryRow extends PostSummaryRow {
  description: string;
}

export interface UserSearchSignals {
  favoriteCategoryIds: string[];
  interestKeywords: string[];
}

export interface PostPhoneRevealRow {
  id: string;
  seller_id: string;
  post_type: PostType;
  status: PostStatus;
  allow_phone_reveal: boolean | null;
  phone_number: string | null;
}

export interface PhoneRevealEventRow {
  id: string;
  viewer_id: string;
  post_id: string;
  seller_id: string;
  revealed_at: Date | string;
}

@Injectable()
export class PostRepository extends BaseRepository<PostRow> {
  constructor(postgresService: PostgresService) {
    super(postgresService, 'posts');
  }

  async insertPost(
    params: {
      ownerId: string;
      postType: PostType;
      title: string;
      description: string;
      categoryId: string;
      province: string;
    },
    client: PoolClient,
  ): Promise<PostRow> {
    const res = await this.executeQuery<PostRow>(
      `INSERT INTO "posts" ("owner_id", "post_type", "title", "description", "category_id", "province", "status")
       VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE')
       RETURNING *;`,
      [
        params.ownerId,
        params.postType,
        params.title,
        params.description,
        params.categoryId,
        params.province,
      ],
      client,
    );
    return res.rows[0];
  }

  async insertSellDetails(
    params: {
      postId: string;
      price: number;
      condition: string;
      allowPhoneReveal: boolean;
    },
    client: PoolClient,
  ): Promise<SellDetailRow> {
    const res = await this.executeQuery<SellDetailRow>(
      `INSERT INTO "sell_details" ("post_id", "price", "condition", "allow_phone_reveal")
       VALUES ($1, $2, $3, $4)
       RETURNING *;`,
      [params.postId, params.price, params.condition, params.allowPhoneReveal],
      client,
    );
    return res.rows[0];
  }

  async insertBuyRequestDetails(
    params: { postId: string; budgetMin: number; budgetMax: number },
    client: PoolClient,
  ): Promise<BuyRequestDetailRow> {
    const res = await this.executeQuery<BuyRequestDetailRow>(
      `INSERT INTO "buy_request_details" ("post_id", "budget_min", "budget_max")
       VALUES ($1, $2, $3)
       RETURNING *;`,
      [params.postId, params.budgetMin, params.budgetMax],
      client,
    );
    return res.rows[0];
  }

  async insertPostImages(
    postId: string,
    images: Array<{ storageKey: string; sortOrder: number }>,
    client: PoolClient,
  ): Promise<PostImageRow[]> {
    const inserted: PostImageRow[] = [];
    for (const img of images) {
      const res = await this.executeQuery<PostImageRow>(
        `INSERT INTO "post_images" ("post_id", "storage_key", "sort_order")
         VALUES ($1, $2, $3)
         RETURNING *;`,
        [postId, img.storageKey, img.sortOrder],
        client,
      );
      inserted.push(res.rows[0]);
    }
    return inserted;
  }

  async findPostDetailById(
    postId: string,
  ): Promise<{ post: PostDetailRow; images: PostImageRow[] } | null> {
    const postRes = await this.executeQuery<PostDetailRow>(
      `SELECT
         p."id", p."owner_id", p."post_type", p."title", p."description",
         p."category_id", p."province", p."status", p."close_reason",
         p."ended_at", p."created_at", p."updated_at", p."buyer_id",
         b."display_name" AS "buyer_display_name",
         u."display_name" AS "owner_display_name",
         u."verification_status" AS "owner_verification_status",
         u."reputation_score" AS "owner_reputation_score",
         u."province" AS "owner_province",
         sd."price", sd."condition", sd."allow_phone_reveal",
         brd."budget_min", brd."budget_max"
       FROM "posts" p
       INNER JOIN "users" u ON u."id" = p."owner_id"
       LEFT JOIN "users" b ON b."id" = p."buyer_id" AND b."deleted_at" IS NULL
       LEFT JOIN "sell_details" sd ON sd."post_id" = p."id"
       LEFT JOIN "buy_request_details" brd ON brd."post_id" = p."id"
       WHERE p."id" = $1
         AND p."deleted_at" IS NULL
         AND u."deleted_at" IS NULL
       LIMIT 1;`,
      [postId],
    );

    const post = postRes.rows[0];
    if (!post) {
      return null;
    }

    const imgRes = await this.executeQuery<PostImageRow>(
      `SELECT "id", "post_id", "storage_key", "sort_order"
       FROM "post_images"
       WHERE "post_id" = $1
       ORDER BY "sort_order" ASC, "id" ASC;`,
      [postId],
    );

    return { post, images: imgRes.rows };
  }

  async findMyPostsPaginated(
    ownerId: string,
    page: number,
    limit: number,
    status?: PostStatus,
  ): Promise<{ rows: PostSummaryRow[]; total: number }> {
    const params: unknown[] = [ownerId];
    let whereSql = `p."owner_id" = $1 AND p."deleted_at" IS NULL`;

    if (status) {
      params.push(status);
      whereSql += ` AND p."status" = $${params.length}`;
    }

    const totalRes = await this.executeQuery<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM "posts" p WHERE ${whereSql};`,
      params,
    );
    const total = totalRes.rows[0]?.total ?? 0;

    const offset = (page - 1) * limit;
    const listParams = [...params, limit, offset];
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;

    const rowsRes = await this.executeQuery<PostSummaryRow>(
      `SELECT
         p."id", p."post_type", p."title", p."category_id", p."province", p."status", p."created_at",
         sd."price",
         brd."budget_min", brd."budget_max",
         img."storage_key" AS "thumbnail_storage_key"
       FROM "posts" p
       LEFT JOIN "sell_details" sd ON sd."post_id" = p."id"
       LEFT JOIN "buy_request_details" brd ON brd."post_id" = p."id"
       LEFT JOIN LATERAL (
         SELECT pi."storage_key"
         FROM "post_images" pi
         WHERE pi."post_id" = p."id"
         ORDER BY pi."sort_order" ASC, pi."id" ASC
         LIMIT 1
       ) img ON true
       WHERE ${whereSql}
       ORDER BY p."created_at" DESC, p."id" DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx};`,
      listParams,
    );

    return { rows: rowsRes.rows, total };
  }

  /**
   * Users who interacted with a SELL post (a conversation with at least one message, or a phone
   * reveal), excluding the seller and deleted users. Most recent interaction first.
   */
  async findBuyerCandidates(postId: string, sellerId: string): Promise<BuyerCandidateRow[]> {
    const res = await this.executeQuery<BuyerCandidateRow>(
      `WITH interactions AS (
         SELECT
           CASE WHEN c."member_low_id" = $2 THEN c."member_high_id" ELSE c."member_low_id" END AS "user_id",
           'CHAT' AS "kind",
           COALESCE(
             c."last_message_at",
             (SELECT MAX(m."created_at") FROM "messages" m WHERE m."conversation_id" = c."id")
           ) AS "at"
         FROM "conversations" c
         WHERE c."post_id" = $1
           AND $2 IN (c."member_low_id", c."member_high_id")
           AND (
             c."last_message_at" IS NOT NULL
             OR EXISTS (SELECT 1 FROM "messages" m WHERE m."conversation_id" = c."id")
           )
         UNION ALL
         SELECT pre."viewer_id" AS "user_id", 'PHONE_REVEAL' AS "kind", pre."revealed_at" AS "at"
         FROM "phone_reveal_events" pre
         WHERE pre."post_id" = $1 AND pre."seller_id" = $2
       )
       SELECT
         i."user_id",
         u."display_name",
         BOOL_OR(i."kind" = 'CHAT') AS "has_chat",
         BOOL_OR(i."kind" = 'PHONE_REVEAL') AS "has_phone_reveal",
         MAX(i."at") AS "last_interaction_at"
       FROM interactions i
       INNER JOIN "users" u ON u."id" = i."user_id"
       WHERE i."user_id" <> $2
         AND u."deleted_at" IS NULL
       GROUP BY i."user_id", u."display_name"
       ORDER BY MAX(i."at") DESC NULLS LAST, i."user_id" ASC
       LIMIT 100;`,
      [postId, sellerId],
    );
    return res.rows;
  }

  async findPurchasedPostsPaginated(
    buyerId: string,
    page: number,
    limit: number,
  ): Promise<{ rows: PostSummaryRow[]; total: number }> {
    const whereSql =
      `p."buyer_id" = $1 AND p."status" = 'SOLD' AND p."post_type" = 'SELL'` +
      ` AND p."deleted_at" IS NULL`;

    const totalRes = await this.executeQuery<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM "posts" p WHERE ${whereSql};`,
      [buyerId],
    );
    const total = totalRes.rows[0]?.total ?? 0;
    const offset = (page - 1) * limit;

    const rowsRes = await this.executeQuery<PostSummaryRow>(
      `SELECT
         p."id", p."post_type", p."title", p."category_id", p."province", p."status", p."created_at",
         sd."price",
         NULL::numeric AS "budget_min", NULL::numeric AS "budget_max",
         img."storage_key" AS "thumbnail_storage_key"
       FROM "posts" p
       LEFT JOIN "sell_details" sd ON sd."post_id" = p."id"
       LEFT JOIN LATERAL (
         SELECT pi."storage_key"
         FROM "post_images" pi
         WHERE pi."post_id" = p."id"
         ORDER BY pi."sort_order" ASC, pi."id" ASC
         LIMIT 1
       ) img ON true
       WHERE ${whereSql}
       ORDER BY p."ended_at" DESC NULLS LAST, p."id" DESC
       LIMIT $2 OFFSET $3;`,
      [buyerId, limit, offset],
    );

    return { rows: rowsRes.rows, total };
  }

  async findPostForPhoneReveal(postId: string): Promise<PostPhoneRevealRow | null> {
    const res = await this.executeQuery<PostPhoneRevealRow>(
      `SELECT
         p."id",
         p."owner_id" AS "seller_id",
         p."post_type",
         p."status",
         sd."allow_phone_reveal",
         u."phone_number"
       FROM "posts" p
       INNER JOIN "users" u ON u."id" = p."owner_id"
       LEFT JOIN "sell_details" sd ON sd."post_id" = p."id"
       WHERE p."id" = $1
         AND p."deleted_at" IS NULL
         AND u."deleted_at" IS NULL
       LIMIT 1;`,
      [postId],
    );
    return res.rows[0] ?? null;
  }

  async insertPhoneRevealEvent(
    viewerId: string,
    postId: string,
    sellerId: string,
  ): Promise<PhoneRevealEventRow> {
    const res = await this.executeQuery<PhoneRevealEventRow>(
      `INSERT INTO "phone_reveal_events" ("viewer_id", "post_id", "seller_id", "revealed_at")
       VALUES ($1, $2, $3, clock_timestamp())
       RETURNING "id", "viewer_id", "post_id", "seller_id", "revealed_at";`,
      [viewerId, postId, sellerId],
    );
    return res.rows[0];
  }

  async updatePostStatus(
    postId: string,
    status: PostStatus,
    options?: {
      closeReason?: string | null;
      endedAt?: Date | null;
      buyerId?: string | null;
    },
    client?: PoolClient,
  ): Promise<PostRow | null> {
    const params: unknown[] = [status, postId];
    let setSql = `"status" = $1, "updated_at" = clock_timestamp()`;

    if (options?.endedAt !== undefined) {
      params.push(options.endedAt);
      setSql += `, "ended_at" = $${params.length}`;
    }

    if (options?.closeReason !== undefined) {
      params.push(options.closeReason);
      setSql += `, "close_reason" = $${params.length}`;
    }

    if (options?.buyerId !== undefined) {
      params.push(options.buyerId);
      setSql += `, "buyer_id" = $${params.length}`;
    }

    const res = await this.executeQuery<PostRow>(
      `UPDATE "posts" p
       SET ${setSql}
       WHERE p."id" = $2 AND p."deleted_at" IS NULL
       RETURNING *;`,
      params,
      client,
    );
    return res.rows[0] ?? null;
  }

  async findUserSearchSignals(userId: string): Promise<UserSearchSignals> {
    try {
      const res = await this.executeQuery<{
        favorite_category_ids: string[] | null;
        interest_keywords: string[] | null;
      }>(
        `SELECT "favorite_category_ids", "interest_keywords"
         FROM "user_preferences"
         WHERE "user_id" = $1
         LIMIT 1;`,
        [userId],
      );
      const row = res.rows[0];
      return {
        favoriteCategoryIds: Array.isArray(row?.favorite_category_ids)
          ? row.favorite_category_ids
          : [],
        interestKeywords: Array.isArray(row?.interest_keywords)
          ? row.interest_keywords
          : [],
      };
    } catch {
      return { favoriteCategoryIds: [], interestKeywords: [] };
    }
  }

  async searchActivePostsPaginated(params: {
    page: number;
    limit: number;
    q?: string;
    type?: PostType;
    categoryId?: string;
    min?: number;
    max?: number;
    province?: string;
  }): Promise<{ rows: SearchPostSummaryRow[]; total: number }> {
    const queryParams: unknown[] = [];
    const conditions: string[] = [
      `p."status" = 'ACTIVE'`,
      `p."deleted_at" IS NULL`,
      `u."deleted_at" IS NULL`,
      `u."verification_status" = 'APPROVED'`,
    ];

    if (params.type) {
      queryParams.push(params.type);
      conditions.push(`p."post_type" = $${queryParams.length}`);
    }

    if (params.categoryId) {
      queryParams.push(params.categoryId);
      conditions.push(`p."category_id" = $${queryParams.length}`);
    }

    if (params.province) {
      queryParams.push(params.province.trim());
      conditions.push(
        `LOWER(TRIM(p."province")) = LOWER(TRIM($${queryParams.length}))`,
      );
    }

    if (params.q) {
      const escaped = params.q
        .trim()
        .replace(/\\/g, '\\\\')
        .replace(/%/g, '\\%')
        .replace(/_/g, '\\_');
      queryParams.push(`%${escaped}%`);
      conditions.push(
        `(p."title" ILIKE $${queryParams.length} ESCAPE '\\' OR p."description" ILIKE $${queryParams.length} ESCAPE '\\')`,
      );
    }

    if (params.min !== undefined) {
      queryParams.push(params.min);
      const minIdx = queryParams.length;
      conditions.push(
        `((p."post_type" = 'SELL' AND sd."price" >= $${minIdx}) OR (p."post_type" = 'BUY_REQUEST' AND brd."budget_max" >= $${minIdx}))`,
      );
    }

    if (params.max !== undefined) {
      queryParams.push(params.max);
      const maxIdx = queryParams.length;
      conditions.push(
        `((p."post_type" = 'SELL' AND sd."price" <= $${maxIdx}) OR (p."post_type" = 'BUY_REQUEST' AND brd."budget_min" <= $${maxIdx}))`,
      );
    }

    const whereSql = conditions.join(' AND ');
    const countRes = await this.executeQuery<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM "posts" p
       INNER JOIN "users" u ON u."id" = p."owner_id"
       LEFT JOIN "sell_details" sd ON sd."post_id" = p."id"
       LEFT JOIN "buy_request_details" brd ON brd."post_id" = p."id"
       WHERE ${whereSql};`,
      queryParams,
    );
    const total = countRes.rows[0]?.total ?? 0;
    if (total === 0) {
      return { rows: [], total: 0 };
    }

    const offset = (params.page - 1) * params.limit;
    const listParams = [...queryParams, params.limit, offset];
    const limitIdx = queryParams.length + 1;
    const offsetIdx = queryParams.length + 2;

    const rowsRes = await this.executeQuery<SearchPostSummaryRow>(
      `SELECT
         p."id", p."post_type", p."title", p."description", p."category_id", p."province", p."status", p."created_at",
         sd."price",
         brd."budget_min", brd."budget_max",
         img."storage_key" AS "thumbnail_storage_key"
       FROM "posts" p
       INNER JOIN "users" u ON u."id" = p."owner_id"
       LEFT JOIN "sell_details" sd ON sd."post_id" = p."id"
       LEFT JOIN "buy_request_details" brd ON brd."post_id" = p."id"
       LEFT JOIN LATERAL (
         SELECT pi."storage_key"
         FROM "post_images" pi
         WHERE pi."post_id" = p."id"
         ORDER BY pi."sort_order" ASC, pi."id" ASC
         LIMIT 1
       ) img ON true
       WHERE ${whereSql}
       ORDER BY p."created_at" DESC, p."id" DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx};`,
      listParams,
    );

    return { rows: rowsRes.rows, total };
  }

  async updatePostContent(
    postId: string,
    data: {
      title?: string;
      description?: string;
      categoryId?: string;
      province?: string;
    },
    client: PoolClient,
  ): Promise<PostRow | null> {
    const params: unknown[] = [];
    const setClauses: string[] = [];

    if (data.title !== undefined) {
      params.push(data.title);
      setClauses.push(`"title" = $${params.length}`);
    }
    if (data.description !== undefined) {
      params.push(data.description);
      setClauses.push(`"description" = $${params.length}`);
    }
    if (data.categoryId !== undefined) {
      params.push(data.categoryId);
      setClauses.push(`"category_id" = $${params.length}`);
    }
    if (data.province !== undefined) {
      params.push(data.province);
      setClauses.push(`"province" = $${params.length}`);
    }

    setClauses.push(`"updated_at" = clock_timestamp()`);
    params.push(postId);

    const res = await this.executeQuery<PostRow>(
      `UPDATE "posts"
       SET ${setClauses.join(', ')}
       WHERE "id" = $${params.length} AND "deleted_at" IS NULL
       RETURNING *;`,
      params,
      client,
    );
    return res.rows[0] ?? null;
  }

  async updateSellDetails(
    postId: string,
    data: {
      price?: number;
      condition?: string;
      allowPhoneReveal?: boolean;
    },
    client: PoolClient,
  ): Promise<SellDetailRow | null> {
    const params: unknown[] = [];
    const setClauses: string[] = [];

    if (data.price !== undefined) {
      params.push(data.price);
      setClauses.push(`"price" = $${params.length}`);
    }
    if (data.condition !== undefined) {
      params.push(data.condition);
      setClauses.push(`"condition" = $${params.length}`);
    }
    if (data.allowPhoneReveal !== undefined) {
      params.push(data.allowPhoneReveal);
      setClauses.push(`"allow_phone_reveal" = $${params.length}`);
    }

    if (setClauses.length === 0) {
      return null;
    }

    params.push(postId);
    const res = await this.executeQuery<SellDetailRow>(
      `UPDATE "sell_details"
       SET ${setClauses.join(', ')}
       WHERE "post_id" = $${params.length}
       RETURNING *;`,
      params,
      client,
    );
    return res.rows[0] ?? null;
  }

  async updateBuyRequestDetails(
    postId: string,
    data: {
      budgetMin?: number;
      budgetMax?: number;
    },
    client: PoolClient,
  ): Promise<BuyRequestDetailRow | null> {
    const params: unknown[] = [];
    const setClauses: string[] = [];

    if (data.budgetMin !== undefined) {
      params.push(data.budgetMin);
      setClauses.push(`"budget_min" = $${params.length}`);
    }
    if (data.budgetMax !== undefined) {
      params.push(data.budgetMax);
      setClauses.push(`"budget_max" = $${params.length}`);
    }

    if (setClauses.length === 0) {
      return null;
    }

    params.push(postId);
    const res = await this.executeQuery<BuyRequestDetailRow>(
      `UPDATE "buy_request_details"
       SET ${setClauses.join(', ')}
       WHERE "post_id" = $${params.length}
       RETURNING *;`,
      params,
      client,
    );
    return res.rows[0] ?? null;
  }

  async insertStatusAuditLog(
    params: {
      actorId: string;
      action: string;
      postId: string;
      details: Record<string, unknown>;
    },
    client?: PoolClient,
  ): Promise<void> {
    await this.executeQuery(
      `INSERT INTO "audit_logs" ("actor_type", "actor_id", "action", "target_type", "target_id", "details")
       VALUES ('USER', $1, $2, 'POST', $3, $4::jsonb);`,
      [params.actorId, params.action, params.postId, JSON.stringify(params.details)],
      client,
    );
  }
}
