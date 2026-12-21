'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, type PaginatedResult } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { canPublishMarketplacePosts } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { marketplaceError } from '../../marketplace/api';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import type {
  BuyerCandidate,
  BuyerInteraction,
  MyPost,
  MyPostFilter,
  PostDetail,
  PostStatus,
  PostStatusChange,
} from '../types';
import styles from './my-posts.module.css';

type Load<T> =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: T };

type PostAction = PostStatusChange['action'];
type SelectedAction = { post: MyPost; action: PostAction };

const statuses = ['ALL', 'ACTIVE', 'HIDDEN', 'SOLD', 'CLOSED'] as const;
const labels: Record<MyPostFilter, string> = {
  ALL: 'Tất cả',
  ACTIVE: 'Đang hiển thị',
  HIDDEN: 'Đã ẩn',
  SOLD: 'Đã bán',
  CLOSED: 'Đã đóng',
};
const iconPaths = {
  tag: 'M3 11.5 11.5 3H21v9.5L12.5 21 3 11.5ZM16.5 7.5h.01',
  eye: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  hidden: 'M3 3l18 18M10 5.7c.6-.1 1.3-.2 2-.2 6.4 0 10 6.5 10 6.5a16 16 0 0 1-3.4 4.1M6.2 6.9C3.5 9 2 12 2 12s3.6 6.5 10 6.5c1.4 0 2.7-.3 3.8-.7',
  check: 'm5 12 4 4L19 6',
  calendar: 'M4 6h16v14H4V6Zm0 4h16M8 4v4m8-4v4',
};
const metrics = [
  { status: 'ALL', label: 'Tổng tin đăng', icon: 'tag' },
  { status: 'ACTIVE', label: labels.ACTIVE, icon: 'eye' },
  { status: 'HIDDEN', label: labels.HIDDEN, icon: 'hidden' },
  { status: 'SOLD', label: labels.SOLD, icon: 'check' },
] as const;
const actionLabels: Record<PostAction, string> = {
  hide: 'Ẩn tin',
  activate: 'Mở lại',
  sold: 'Đánh dấu đã bán',
  close: 'Đóng tin',
};
const actionHints: Record<PostAction, string> = {
  hide: 'Tin sẽ ngừng xuất hiện trên bảng tin.',
  activate: 'Tin sẽ xuất hiện lại trên bảng tin.',
  sold: 'Tin sẽ chuyển sang Đã bán và kết thúc hiển thị trên bảng tin. Người mua bạn chọn vẫn xem được tin và có thể báo cáo nếu có vấn đề.',
  close: 'Tin tìm mua sẽ được đóng sau khi bạn xác nhận.',
};
const interactionLabels: Record<BuyerInteraction, string> = {
  CHAT: 'Đã nhắn tin',
  PHONE_REVEAL: 'Đã xem SĐT',
  BOTH: 'Đã nhắn tin · Đã xem SĐT',
};
/** Radio value for "sold outside the platform" (no buyerId is sent). */
const outsideBuyer = 'OUTSIDE';
const pageSize = 6;
const reasonLimit = 100;
const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const calendar = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh',
});

function PostIcon({ name }: { name: keyof typeof iconPaths }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={iconPaths[name]} />
    </svg>
  );
}

function postPrice(post: MyPost) {
  if (post.postType === 'SELL') return post.price == null ? undefined : currency.format(post.price);
  if (post.budgetMin == null || post.budgetMax == null) return undefined;
  return `${currency.format(post.budgetMin)} – ${currency.format(post.budgetMax)}`;
}

function PostRow({ post, onAction }: { post: MyPost; onAction: (selection: SelectedAction) => void }) {
  const [failedThumbnail, setFailedThumbnail] = useState<string>();
  const thumbnail = post.thumbnailUrl;
  const imageVisible = thumbnail && /^https?:\/\//i.test(thumbnail) && thumbnail !== failedThumbnail;
  const price = postPrice(post);
  const postHref = `/posts/${encodeURIComponent(post.id)}`;
  const open = post.status === 'ACTIVE' || post.status === 'HIDDEN';
  const visibilityAction = post.status === 'HIDDEN' ? 'activate' : 'hide';
  const terminalAction = post.postType === 'SELL' ? 'sold' : 'close';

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
        <h2><Link href={postHref}>{post.title}</Link></h2>
        {price && <p className={styles.price}>{price}</p>}
        <div className={styles.rowMeta}>
          <span>{post.postType === 'SELL' ? 'Tin bán' : 'Tin tìm mua'}</span>
          <time dateTime={post.createdAt}><PostIcon name="calendar" /> Đăng ngày {calendar.format(new Date(post.createdAt))}</time>
        </div>
      </div>
      <div className={styles.rowStatus}>
        <span className={styles.status} data-status={post.status}>{labels[post.status]}</span>
      </div>
      <div className={styles.rowActions}>
        <Link
          className={styles.button}
          href={`${postHref}/edit?type=${post.postType}`}
          aria-label={`Chỉnh sửa ${post.title}`}
        >
          Chỉnh sửa
        </Link>
        {open ? (
          <>
            <button
              type="button"
              className={styles.button}
              aria-label={actionLabels[visibilityAction] + ' ' + post.title}
              onClick={() => onAction({ post, action: visibilityAction })}
            >
              {actionLabels[visibilityAction]}
            </button>
            <button
              type="button"
              className={styles.button}
              aria-label={actionLabels[terminalAction] + ' ' + post.title}
              onClick={() => onAction({ post, action: terminalAction })}
            >
              {actionLabels[terminalAction]}
            </button>
          </>
        ) : (
          <Link className={styles.button} href={postHref}>Xem chi tiết</Link>
        )}
      </div>
    </li>
  );
}

function BuyerPicker({
  candidates,
  value,
  disabled,
  invalid,
  onChange,
  onRetry,
}: {
  candidates: Load<BuyerCandidate[]>;
  value: string;
  disabled: boolean;
  invalid: boolean;
  onChange: (value: string) => void;
  onRetry: () => void;
}) {
  const name = useId();
  const errorId = useId();
  return (
    <fieldset
      className={styles.buyerPicker}
      disabled={disabled}
      aria-busy={candidates.kind === 'loading'}
      aria-describedby={invalid ? errorId : undefined}
    >
      <legend>Bạn đã bán cho ai?</legend>
      {candidates.kind === 'loading' && (
        <p className={styles.buyerHint} role="status">Đang tải danh sách người đã liên hệ…</p>
      )}
      {candidates.kind === 'error' && (
        <div className={styles.buyerHint}>
          <p role="alert">Chưa tải được danh sách người mua. {candidates.message}</p>
          <button type="button" className={styles.button} onClick={onRetry}>
            Thử lại danh sách người mua
          </button>
        </div>
      )}
      {candidates.kind === 'ready' && candidates.data.length === 0 && (
        <p className={styles.buyerHint}>
          Chưa có ai nhắn tin hoặc xem số điện thoại của bạn cho tin này.
        </p>
      )}
      {candidates.kind !== 'loading' && (
        <ul className={styles.buyerOptions}>
          {candidates.kind === 'ready' &&
            candidates.data.map((candidate) => (
              <li key={candidate.id}>
                <label>
                  <input
                    type="radio"
                    name={name}
                    value={candidate.id}
                    checked={value === candidate.id}
                    onChange={() => onChange(candidate.id)}
                  />
                  <span>
                    <strong>{candidate.displayName}</strong>
                    <small>{interactionLabels[candidate.interaction]}</small>
                  </span>
                </label>
              </li>
            ))}
          <li>
            <label>
              <input
                type="radio"
                name={name}
                value={outsideBuyer}
                checked={value === outsideBuyer}
                onChange={() => onChange(outsideBuyer)}
              />
              <span>
                <strong>Bán cho người ngoài hệ thống</strong>
                <small>Không gán người mua cho tin này.</small>
              </span>
            </label>
          </li>
        </ul>
      )}
      {invalid && (
        <p className={styles.error} id={errorId} role="alert">
          Vui lòng chọn người mua hoặc “Bán cho người ngoài hệ thống”.
        </p>
      )}
    </fieldset>
  );
}

function PostActionDialog({
  client,
  selection,
  onClose,
  onSaved,
}: {
  client: AuthApi;
  selection: SelectedAction;
  onClose: () => void;
  onSaved: (status: PostStatus) => void;
}) {
  const { post, action } = selection;
  const titleId = useId();
  const reasonId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [candidates, setCandidates] = useState<Load<BuyerCandidate[]>>({ kind: 'loading' });
  const [candidatesAttempt, setCandidatesAttempt] = useState(0);
  const [buyerChoice, setBuyerChoice] = useState('');
  const [buyerError, setBuyerError] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    reasonInput.current?.focus();
    return () => request.current?.abort();
  }, []);

  useEffect(() => {
    if (action !== 'sold') return;
    const controller = new AbortController();
    void client.listBuyerCandidates(post.id, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        setCandidates({ kind: 'ready', data });
        setBuyerChoice((current) =>
          current && (current === outsideBuyer || data.some((item) => item.id === current))
            ? current
            : data.length === 0
              ? outsideBuyer
              : '',
        );
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) {
          client.clearSession();
          return;
        }
        setCandidates({ kind: 'error', message: marketplaceError(failure) });
      },
    );
    return () => controller.abort();
  }, [action, candidatesAttempt, client, post.id]);

  function reloadCandidates() {
    setCandidates({ kind: 'loading' });
    setCandidatesAttempt((value) => value + 1);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const trimmedReason = reason.trim();
    if (action === 'close' && (!trimmedReason || trimmedReason.length > reasonLimit)) {
      setReasonError(true);
      reasonInput.current?.focus();
      return;
    }
    if (action === 'sold' && (candidates.kind === 'loading' || !buyerChoice)) {
      if (candidates.kind !== 'loading') setBuyerError(true);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    try {
      let updated: PostDetail;
      if (action === 'sold') {
        const buyerId = buyerChoice === outsideBuyer ? undefined : buyerChoice;
        updated = await client.markSold(post.id, buyerId, controller.signal);
      } else {
        const change: PostStatusChange =
          action === 'close' ? { action, reason: trimmedReason } : { action };
        updated = await client.changePostStatus(post.id, change, controller.signal);
      }
      if (controller.signal.aborted) return;
      onSaved(updated.status);
      dialog.current?.close();
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 401) {
        client.clearSession();
        return;
      }
      if (
        action === 'sold' &&
        failure instanceof ApiError &&
        (failure.code === 'BUYER_NOT_ELIGIBLE' || failure.status === 422)
      ) {
        setError(
          'Người mua đã chọn chưa từng nhắn tin hoặc xem số điện thoại của bạn cho tin này. Vui lòng chọn lại.',
        );
        setBuyerChoice('');
        reloadCandidates();
        return;
      }
      setError(marketplaceError(failure));
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setPending(false);
      }
    }
  }

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => {
        if (request.current) event.preventDefault();
      }}
    >
      <form onSubmit={submit} noValidate className={styles.dialogBody} aria-busy={pending}>
        <header>
          <h2 id={titleId}>{actionLabels[action]}</h2>
          <p className={styles.dialogTitle}>{post.title}</p>
        </header>
        <p>{actionHints[action]}</p>
        {action === 'sold' && (
          <BuyerPicker
            candidates={candidates}
            value={buyerChoice}
            disabled={pending}
            invalid={buyerError}
            onRetry={reloadCandidates}
            onChange={(value) => {
              setBuyerChoice(value);
              setBuyerError(false);
            }}
          />
        )}
        {action === 'close' && (
          <div className={styles.field}>
            <label htmlFor={reasonId}>Lý do đóng tin</label>
            <textarea
              ref={reasonInput}
              id={reasonId}
              value={reason}
              rows={3}
              required
              maxLength={reasonLimit}
              disabled={pending}
              aria-invalid={reasonError}
              aria-describedby={reasonError ? reasonId + '-error' : undefined}
              onChange={(event) => {
                setReason(event.currentTarget.value);
                if (reasonError) setReasonError(false);
              }}
            />
            {reasonError && (
              <p className={styles.error} id={reasonId + '-error'} role="alert">
                Vui lòng nhập lý do từ 1 đến 100 ký tự.
              </p>
            )}
          </div>
        )}
        {error && <p className={styles.error} role="alert">{error}</p>}
        <footer className={styles.dialogActions}>
          <button type="button" className={styles.button} disabled={pending} onClick={() => dialog.current?.close()}>
            Hủy
          </button>
          <button
            type="submit"
            className={styles.primaryButton}
            disabled={pending || (action === 'sold' && candidates.kind === 'loading')}
          >
            {pending ? 'Đang cập nhật…' : 'Xác nhận'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function MyPostsContent({ client }: { client: AuthApi }) {
  const [list, setList] = useState<Load<PaginatedResult<MyPost>>>({ kind: 'loading' });
  const [counts, setCounts] = useState<Load<Map<MyPostFilter, number>>>({ kind: 'loading' });
  const [listAttempt, setListAttempt] = useState(0);
  const [countsAttempt, setCountsAttempt] = useState(0);
  const [filter, setFilter] = useState<MyPostFilter>('ALL');
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<SelectedAction>();
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const request = new AbortController();
    void client.listMyPosts(filter, page, request.signal, pageSize).then(
      (data) => {
        if (request.signal.aborted) return;
        const lastPage = Math.max(1, data.meta.totalPages);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setList({ kind: 'ready', data });
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) client.clearSession();
        setList({ kind: 'error', message: marketplaceError(error) });
      },
    );
    return () => request.abort();
  }, [client, filter, listAttempt, page]);

  useEffect(() => {
    const request = new AbortController();
    void Promise.all(
      statuses.map(async (status) => {
        const { meta } = await client.listMyPosts(status, 1, request.signal, 1);
        return [status, meta.total] as const;
      }),
    ).then(
      (values) => {
        if (!request.signal.aborted) setCounts({ kind: 'ready', data: new Map(values) });
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) client.clearSession();
        setCounts({ kind: 'error', message: marketplaceError(error) });
        request.abort();
      },
    );
    return () => request.abort();
  }, [client, countsAttempt]);

  function selectFilter(value: MyPostFilter) {
    if (filter === value && page === 1) return;
    setList({ kind: 'loading' });
    setFilter(value);
    setPage(1);
    setNotice('');
  }

  function movePage(value: number) {
    setList({ kind: 'loading' });
    setPage(value);
  }

  function reloadList() {
    setList({ kind: 'loading' });
    setListAttempt((value) => value + 1);
  }

  function reloadCounts() {
    setCounts({ kind: 'loading' });
    setCountsAttempt((value) => value + 1);
  }

  const shown = list.kind === 'ready' ? list.data : undefined;

  return (
    <>
      <ul className={styles.metrics} aria-label="Thống kê tin đăng" aria-busy={counts.kind === 'loading'}>
        {metrics.map(({ status, label, icon }) => (
          <li key={status} className={styles.metric} data-status={status}>
            <span className={styles.metricIcon}><PostIcon name={icon} /></span>
            <div>
              <p>{label}</p>
              <strong>{counts.kind === 'ready' ? counts.data.get(status) : '—'}</strong>
            </div>
          </li>
        ))}
      </ul>
      {counts.kind === 'error' && (
        <div className={styles.feedback}>
          <p role="alert">Chưa tải được số liệu. {counts.message}</p>
          <button type="button" className={styles.button} onClick={reloadCounts}>Thử lại số liệu</button>
        </div>
      )}
      <div className={styles.filters} role="group" aria-label="Lọc tin theo trạng thái">
        {statuses.map((status) => (
          <button key={status} type="button" aria-pressed={filter === status} onClick={() => selectFilter(status)}>
            {labels[status]}{counts.kind === 'ready' ? ` (${counts.data.get(status)})` : ''}
          </button>
        ))}
      </div>
      <p className={notice ? styles.notice : styles.visuallyHidden} role="status">{notice}</p>
      {list.kind === 'loading' && <p className={styles.state} role="status">Đang tải tin của bạn…</p>}
      {list.kind === 'error' && (
        <div className={styles.state}>
          <p role="alert">{list.message}</p>
          <button type="button" className={styles.button} onClick={reloadList}>Thử lại danh sách</button>
        </div>
      )}
      {shown && shown.data.length > 0 && (
        <ul className={styles.list} aria-label="Danh sách tin của tôi">
          {shown.data.map((post) => <PostRow key={post.id} post={post} onAction={setSelection} />)}
        </ul>
      )}
      {shown && shown.data.length === 0 && (
        <p className={styles.state}>{filter === 'ALL' ? 'Bạn chưa có tin đăng nào.' : 'Chưa có tin nào ở trạng thái này.'}</p>
      )}
      {shown && shown.meta.totalPages > 1 && (
        <nav className={styles.pagination} aria-label="Phân trang tin của tôi">
          <button type="button" className={styles.button} disabled={page <= 1} onClick={() => movePage(page - 1)}>
            Trang trước
          </button>
          <span>Trang {page}/{shown.meta.totalPages}</span>
          <button type="button" className={styles.button} disabled={page >= shown.meta.totalPages} onClick={() => movePage(page + 1)}>
            Trang sau
          </button>
        </nav>
      )}
      {selection && (
        <PostActionDialog
          client={client}
          selection={selection}
          onClose={() => setSelection(undefined)}
          onSaved={(status) => {
            setNotice(`Đã cập nhật trạng thái của “${selection.post.title}” thành ${labels[status]}.`);
            reloadList();
            reloadCounts();
          }}
        />
      )}
    </>
  );
}

export function MyPostsPage({ client = authApi }: { client?: AuthApi }) {
  const session = useSession(client);
  const canManage = canPublishMarketplacePosts(session?.user);

  return (
    <MarketplaceShell client={client} section="my-posts">
      {session && (
        <section className={styles.workspace} aria-labelledby="my-posts-title">
          <header className={styles.heading}>
            <div>
              <h1 id="my-posts-title">Tin của tôi</h1>
              <p>Quản lý và theo dõi các tin đăng của bạn.</p>
            </div>
            {canManage && (
              <Link href="/posts/new" className={styles.primaryButton}>
                <span aria-hidden="true">+</span> Đăng tin mới
              </Link>
            )}
          </header>
          {!canManage ? (
            <p className={styles.state} role="alert">Chức năng này dành cho tài khoản sinh viên đã xác thực.</p>
          ) : client.mode === 'live' ? (
            <MyPostsContent key={session.user.id} client={client} />
          ) : (
            <p className={styles.state} role="status">Tin của tôi cần kết nối API.</p>
          )}
        </section>
      )}
    </MarketplaceShell>
  );
}
