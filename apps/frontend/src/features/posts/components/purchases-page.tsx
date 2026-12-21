'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, type PaginatedResult } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { canPublishMarketplacePosts } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { marketplaceError } from '../../marketplace/api';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import type { PurchasedPost } from '../types';
import styles from './my-posts.module.css';

type Load<T> =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: T };

const pageSize = 10;
const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const calendar = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh',
});

function PurchaseRow({ post }: { post: PurchasedPost }) {
  const [failedThumbnail, setFailedThumbnail] = useState<string>();
  const thumbnail = post.thumbnailUrl;
  const imageVisible = thumbnail && /^https?:\/\//i.test(thumbnail) && thumbnail !== failedThumbnail;
  const postHref = `/posts/${encodeURIComponent(post.id)}`;

  return (
    <li className={styles.row}>
      <div className={styles.thumbnail}>
        {imageVisible ? (
          <img src={thumbnail} alt="" loading="lazy" onError={() => setFailedThumbnail(thumbnail)} />
        ) : (
          <span>Chưa có ảnh</span>
        )}
      </div>
      <div className={styles.rowBody}>
        <h2>
          <Link href={postHref}>{post.title}</Link>
        </h2>
        {post.price != null && <p className={styles.price}>{currency.format(post.price)}</p>}
        <div className={styles.rowMeta}>
          <span>Tin bán</span>
          <time dateTime={post.createdAt}>Đăng ngày {calendar.format(new Date(post.createdAt))}</time>
        </div>
      </div>
      <div className={styles.rowStatus}>
        <span className={styles.status} data-status="SOLD">
          Đã mua
        </span>
      </div>
      <div className={styles.rowActions}>
        <Link className={styles.button} href={postHref} aria-label={`Xem chi tiết ${post.title}`}>
          Xem chi tiết
        </Link>
      </div>
    </li>
  );
}

function PurchasesContent({ client }: { client: AuthApi }) {
  const [load, setLoad] = useState<Load<PaginatedResult<PurchasedPost>>>({ kind: 'loading' });
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    void client.listPurchases({ page, limit: pageSize }, request.signal).then(
      (data) => {
        if (request.signal.aborted) return;
        const lastPage = Math.max(1, data.meta.totalPages);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setLoad({ kind: 'ready', data });
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) client.clearSession();
        setLoad({ kind: 'error', message: marketplaceError(error) });
      },
    );
    return () => request.abort();
  }, [attempt, client, page]);

  function movePage(value: number) {
    setLoad({ kind: 'loading' });
    setPage(value);
  }

  const shown = load.kind === 'ready' ? load.data : undefined;

  return (
    <>
      {load.kind === 'loading' && (
        <p className={styles.state} role="status">
          Đang tải đồ bạn đã mua…
        </p>
      )}
      {load.kind === 'error' && (
        <div className={styles.state}>
          <p role="alert">{load.message}</p>
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              setLoad({ kind: 'loading' });
              setAttempt((value) => value + 1);
            }}
          >
            Thử lại
          </button>
        </div>
      )}
      {shown && shown.data.length > 0 && (
        <ul className={styles.list} aria-label="Danh sách đồ đã mua">
          {shown.data.map((post) => (
            <PurchaseRow key={post.id} post={post} />
          ))}
        </ul>
      )}
      {shown && shown.data.length === 0 && (
        <p className={styles.state}>
          Chưa có món nào. Khi người bán xác nhận đã bán cho bạn, món đồ sẽ xuất hiện ở đây.
        </p>
      )}
      {shown && shown.meta.totalPages > 1 && (
        <nav className={styles.pagination} aria-label="Phân trang đồ đã mua">
          <button
            type="button"
            className={styles.button}
            disabled={page <= 1}
            onClick={() => movePage(page - 1)}
          >
            Trang trước
          </button>
          <span>
            Trang {page}/{shown.meta.totalPages}
          </span>
          <button
            type="button"
            className={styles.button}
            disabled={page >= shown.meta.totalPages}
            onClick={() => movePage(page + 1)}
          >
            Trang sau
          </button>
        </nav>
      )}
    </>
  );
}

export function PurchasesPage({ client = authApi }: { client?: AuthApi }) {
  const session = useSession(client);

  return (
    <MarketplaceShell client={client} section="purchases">
      {session && (
        <section className={styles.workspace} aria-labelledby="purchases-title">
          <header className={styles.heading}>
            <div>
              <h1 id="purchases-title">Đồ đã mua</h1>
              <p>Các món người bán đã xác nhận bán cho bạn. Mở tin để xem lại hoặc gửi báo cáo.</p>
            </div>
          </header>
          {canPublishMarketplacePosts(session.user) ? (
            <PurchasesContent key={session.user.id} client={client} />
          ) : (
            <p className={styles.state} role="alert">
              Chức năng này dành cho tài khoản sinh viên đã xác thực.
            </p>
          )}
        </section>
      )}
    </MarketplaceShell>
  );
}
