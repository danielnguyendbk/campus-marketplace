'use client';

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ApiError } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { canPublishMarketplacePosts, canReadMarketplacePosts } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { useOpenChat } from '../../chat/components/chat-overlay';
import { openMockConversation } from '../../chat/mock-conversations';
import { marketplaceError } from '../../marketplace/api';
import { FeedCard } from '../../marketplace/components/marketplace-home';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import marketplaceStyles from '../../marketplace/marketplace.module.css';
import type { SearchPost } from '../../marketplace/types';
import { ReportDialog } from '../../reports/components/report-dialog';
import type { PostDetail, PostStatus } from '../types';
import styles from './create-post.module.css';

type PostLoad =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; canRetry: boolean }
  | { kind: 'ready'; post: PostDetail };

type MatchLoad =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; canRetry: boolean }
  | { kind: 'ready'; items: SearchPost[] };

type PhoneReveal =
  | { kind: 'hidden' | 'loading' | 'unavailable' }
  | { kind: 'revealed'; phoneNumber: string }
  | { kind: 'error'; message: string; canRetry: boolean };

const statusLabels: Record<PostStatus, string> = {
  ACTIVE: 'Đang hiển thị',
  HIDDEN: 'Đã ẩn',
  SOLD: 'Đã bán',
  CLOSED: 'Đã đóng',
};

const currency = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 2,
});
const reputation = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function postLoadError(error: unknown): PostLoad {
  if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
    return { kind: 'error', message: 'Không tìm thấy tin đăng.', canRetry: false };
  }
  return {
    kind: 'error',
    message: marketplaceError(error),
    canRetry: !(error instanceof ApiError && error.status === 403),
  };
}

function PostGallery({ post }: { post: PostDetail }) {
  const [selectedId, setSelectedId] = useState<string>();
  const selectedIndex = Math.max(
    0,
    post.images.findIndex((image) => image.id === selectedId),
  );
  const activeImage = post.images[selectedIndex];
  if (!activeImage) return null;

  return (
    <section
      className={`${styles.card} ${styles.listingGallery}`}
      aria-labelledby="post-detail-images-title"
    >
      <div className={styles.galleryHeading}>
        <h2 id="post-detail-images-title">
          {post.postType === 'SELL' ? 'Ảnh sản phẩm' : 'Ảnh tham khảo'}
        </h2>
        {post.images.length > 1 && <span>{selectedIndex + 1} / {post.images.length}</span>}
      </div>
      <div className={styles.galleryMain}>
        <Image
          src={activeImage.url}
          alt={`Ảnh ${selectedIndex + 1} của ${post.title}`}
          width={720}
          height={540}
          referrerPolicy="no-referrer"
          unoptimized
        />
      </div>
      {post.images.length > 1 && (
        <ul className={styles.galleryThumbnails}>
          {post.images.map((image, index) => (
            <li key={image.id}>
              <button
                type="button"
                aria-label={`Xem ảnh ${index + 1}`}
                aria-pressed={index === selectedIndex}
                onClick={() => setSelectedId(image.id)}
              >
                <Image
                  src={image.url}
                  alt=""
                  width={88}
                  height={66}
                  referrerPolicy="no-referrer"
                  unoptimized
                />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PostSeller({ seller }: { seller: NonNullable<PostDetail['owner']> }) {
  const initials = seller.displayName.trim().split(/\s+/).slice(-2)
    .map((word) => word[0]).join('').toLocaleUpperCase('vi');

  return (
    <section className={`${styles.card} ${styles.sellerCard}`} aria-labelledby="post-seller-title">
      <h2 id="post-seller-title">Người bán</h2>
      <div className={styles.sellerIdentity}>
        <span className={styles.sellerAvatar} aria-hidden="true">{initials}</span>
        <strong>{seller.displayName}</strong>
      </div>
      {seller.reputationScore !== undefined && (
        <dl className={styles.sellerFacts}>
          <div>
            <dt>Điểm uy tín người bán</dt>
            <dd>{reputation.format(seller.reputationScore)} / 5</dd>
          </div>
        </dl>
      )}
    </section>
  );
}

function PostDetails({
  client,
  post,
  viewerId,
}: {
  client: AuthApi;
  post: PostDetail;
  viewerId?: string;
}) {
  const [phoneReveal, setPhoneReveal] = useState<PhoneReveal>({ kind: 'hidden' });
  const [reportOpen, setReportOpen] = useState(false);
  const [reportSent, setReportSent] = useState(false);
  const pendingPhoneReveal = useRef<AbortController | null>(null);
  const openChat = useOpenChat();
  const isSell = post.postType === 'SELL';
  const gallery = post.images.length > 0 && <PostGallery post={post} />;
  const seller = post.owner;
  const canContactSeller =
    isSell &&
    post.status === 'ACTIVE' &&
    viewerId &&
    seller &&
    viewerId.toLowerCase() !== seller.id.toLowerCase();
  const sellerId = seller?.id;
  const viewerKey = viewerId?.toLowerCase();
  const isOwner = Boolean(viewerKey && seller && seller.id.toLowerCase() === viewerKey);
  // The assigned buyer of a SOLD post keeps access to it (backend returns it only to them),
  // and counts as having interacted with the seller for reporting purposes.
  const isAssignedBuyer = Boolean(
    isSell &&
      post.status === 'SOLD' &&
      viewerKey &&
      post.buyer &&
      post.buyer.id.toLowerCase() === viewerKey,
  );
  const hasChatOrPhoneInteraction = useSyncExternalStore(
    client.subscribe,
    () => client.hasReportInteraction(post.id),
    () => false,
  );
  const hasReportInteraction = hasChatOrPhoneInteraction || isAssignedBuyer;

  useEffect(() => () => pendingPhoneReveal.current?.abort(), []);

  useEffect(() => {
    if (client.mode !== 'live' || !canContactSeller || !sellerId || hasReportInteraction) return;
    const request = new AbortController();
    void client.checkReportChatInteraction(post.id, sellerId, request.signal).catch((error: unknown) => {
      if (!request.signal.aborted && error instanceof ApiError && error.status === 401) {
        client.clearSession();
      }
    });
    return () => request.abort();
  }, [canContactSeller, client, hasReportInteraction, post.id, sellerId]);

  async function togglePhoneReveal() {
    if (phoneReveal.kind === 'revealed') {
      setPhoneReveal({ kind: 'hidden' });
      return;
    }
    if (pendingPhoneReveal.current) return;

    const controller = new AbortController();
    pendingPhoneReveal.current = controller;
    setPhoneReveal({ kind: 'loading' });

    try {
      const { phoneNumber } = await client.revealSellerPhone(post.id, controller.signal);
      if (controller.signal.aborted) return;
      setPhoneReveal(phoneNumber ? { kind: 'revealed', phoneNumber } : { kind: 'unavailable' });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        client.clearSession();
        return;
      }
      setPhoneReveal({
        kind: 'error',
        message: marketplaceError(error),
        canRetry: !(error instanceof ApiError && error.status === 403),
      });
    } finally {
      pendingPhoneReveal.current = null;
    }
  }

  let phoneAction = 'Xem số điện thoại';
  if (phoneReveal.kind === 'loading') phoneAction = 'Đang tải…';
  if (phoneReveal.kind === 'revealed') phoneAction = 'Ẩn số điện thoại';
  if (phoneReveal.kind === 'error' && phoneReveal.canRetry) phoneAction = 'Thử lại xem số điện thoại';

  const canReport = client.mode === 'live' && hasReportInteraction && !isOwner && !reportSent;
  const reportFeedback = (
    <>
      {reportSent && (
        <p className={styles.contactNote} role="status">
          Đã gửi báo cáo. <Link href="/reports">Xem Báo cáo của tôi</Link>
        </p>
      )}
      {reportOpen && (
        <ReportDialog
          client={client}
          postId={post.id}
          postTitle={post.title}
          onClose={() => setReportOpen(false)}
          onSent={() => setReportSent(true)}
        />
      )}
    </>
  );
  const purchase = isAssignedBuyer && !canContactSeller && (
    <section className={`${styles.card} ${styles.contactCard}`} aria-labelledby="post-purchase-title">
      <h2 id="post-purchase-title">Giao dịch của bạn</h2>
      <p className={styles.contactNote}>
        Người bán đã xác nhận bán món này cho bạn. Nếu giao dịch có vấn đề, bạn có thể gửi báo cáo.
      </p>
      {canReport && (
        <div className={styles.contactActions}>
          <button type="button" className={styles.secondaryAction} onClick={() => setReportOpen(true)}>
            Báo cáo
          </button>
        </div>
      )}
      {reportFeedback}
    </section>
  );
  const contact = canContactSeller && (
    <section className={`${styles.card} ${styles.contactCard}`} aria-labelledby="post-contact-title">
      <h2 id="post-contact-title">Liên hệ người bán</h2>
      <div className={styles.contactActions}>
        <Link
          className={marketplaceStyles.primaryLink}
          href={`/messages?post=${encodeURIComponent(post.id)}`}
          onClick={(event) => {
            if (client.mode === 'live') {
              openChat?.({ postId: post.id }, event);
              return;
            }
            openMockConversation(viewerId, seller.displayName, {
              id: post.id,
              title: post.title,
              price: post.sellDetail.price,
              condition: post.sellDetail.condition,
              imageUrl: post.images[0]?.url,
            });
            openChat?.(post.id, event);
          }}
        >
          Nhắn tin
        </Link>
        {(post.sellDetail.allowPhoneReveal || canReport) && (
          <div className={styles.contactSecondary}>
            {post.sellDetail.allowPhoneReveal && (
              <button
                type="button"
                className={styles.secondaryAction}
                aria-expanded={phoneReveal.kind === 'revealed'}
                aria-controls="post-phone-preview"
                disabled={
                  phoneReveal.kind === 'loading' ||
                  (phoneReveal.kind === 'error' && !phoneReveal.canRetry)
                }
                onClick={togglePhoneReveal}
              >
                {phoneAction}
              </button>
            )}
            {canReport && (
              <button type="button" className={styles.secondaryAction} onClick={() => setReportOpen(true)}>
                Báo cáo
              </button>
            )}
          </div>
        )}
      </div>
      {post.sellDetail.allowPhoneReveal ? (
        <>
          <div id="post-phone-preview" className={styles.phonePreview} role="status">
            {phoneReveal.kind === 'revealed' && <strong>{phoneReveal.phoneNumber}</strong>}
            {phoneReveal.kind === 'unavailable' && <span>Số điện thoại không khả dụng.</span>}
          </div>
          {phoneReveal.kind === 'error' && (
            <p className={styles.contactNote} role="alert">
              {phoneReveal.message}
            </p>
          )}
        </>
      ) : (
        <p className={styles.contactNote}>Người bán không chia sẻ số điện thoại.</p>
      )}
      {reportFeedback}
    </section>
  );

  return (
    <div
      className={styles.listingLayout}
      data-type={post.postType}
      data-has-images={Boolean(gallery)}
      data-has-seller={isSell && Boolean(seller)}
    >
      {isSell && gallery}
      <section
        className={`${styles.card} ${styles.listingInfo}`}
        aria-labelledby="post-detail-title"
      >
        <p className={styles.postStatus}>
          <strong className={isSell ? styles.sellLabel : styles.buyLabel}>
            {isSell ? 'Tin bán' : 'Tin tìm mua'}
          </strong>
          <span className={styles.statusLabel} data-active={post.status === 'ACTIVE'}>
            {statusLabels[post.status]}
          </span>
        </p>
        <h1 id="post-detail-title" className={styles.heading}>
          {post.title}
        </h1>
        <dl className={styles.listingPrice}>
          <dt>{isSell ? 'Giá bán' : 'Khoảng ngân sách'}</dt>
          <dd>
            {isSell
              ? currency.format(post.sellDetail.price)
              : `${currency.format(post.buyRequestDetail.budgetMin)} – ${currency.format(post.buyRequestDetail.budgetMax)}`}
          </dd>
        </dl>
        <dl className={styles.postFacts}>
          <div>
            <dt>Tỉnh / Thành phố</dt>
            <dd>{post.province}</dd>
          </div>
          {isSell && (
            <div>
              <dt>Tình trạng sản phẩm</dt>
              <dd>{post.sellDetail.condition}</dd>
            </div>
          )}
          {isOwner && post.buyer && (
            <div>
              <dt>Người mua</dt>
              <dd>{post.buyer.displayName}</dd>
            </div>
          )}
        </dl>
        {isAssignedBuyer && (
          <p className={styles.purchaseNote} role="note">
            Bạn đã mua món này.
          </p>
        )}
      </section>
      {isSell && seller && (
        <aside className={styles.listingSidebar} aria-label="Người bán và liên hệ">
          {contact}
          {purchase}
          <PostSeller seller={seller} />
        </aside>
      )}
      <section className={`${styles.card} ${styles.listingDescription}`} aria-labelledby="post-description-title">
        <h2 id="post-description-title">Mô tả</h2>
        <p className={styles.postDescription}>{post.description}</p>
      </section>
      {!isSell && gallery}
    </div>
  );
}

function PostMatches({ client, post }: { client: AuthApi; post: PostDetail }) {
  const { id, postType } = post;
  const [load, setLoad] = useState<MatchLoad>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void client.getPostMatches(id, controller.signal).then(
      (items) => {
        if (controller.signal.aborted) return;
        setLoad({
          kind: 'ready',
          items: items.filter((item) => item.id !== id && item.postType !== postType),
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          client.clearSession();
          return;
        }
        setLoad({
          kind: 'error',
          message:
            error instanceof ApiError && [404, 405, 501].includes(error.status)
              ? 'Gợi ý tin đối ứng chưa khả dụng lúc này.'
              : marketplaceError(error),
          canRetry: !(error instanceof ApiError && error.status === 403),
        });
      },
    );
    return () => controller.abort();
  }, [attempt, client, id, postType]);

  return (
    <section className={marketplaceStyles.feedSection} aria-labelledby="post-matches-title">
      <div className={marketplaceStyles.sectionHeading}>
        <h2 id="post-matches-title">
          {postType === 'SELL' ? 'Tin tìm mua phù hợp' : 'Tin đang bán phù hợp'}
        </h2>
      </div>
      {load.kind === 'loading' ? (
        <div role="status">
          <p className={marketplaceStyles.loadingLabel}>Đang tải gợi ý…</p>
          <div className={marketplaceStyles.grid} aria-hidden="true">
            {[1, 2].map((number) => (
              <div key={number} className={marketplaceStyles.skeleton}>
                <div />
                <span />
                <span />
                <span />
              </div>
            ))}
          </div>
        </div>
      ) : load.kind === 'error' ? (
        <div className={marketplaceStyles.feedState} data-kind="error">
          <p role="alert">{load.message}</p>
          {load.canRetry && (
            <button
              type="button"
              className={marketplaceStyles.primaryButton}
              onClick={() => {
                setLoad({ kind: 'loading' });
                setAttempt((value) => value + 1);
              }}
            >
              Tải lại gợi ý
            </button>
          )}
        </div>
      ) : load.items.length === 0 ? (
        <div className={marketplaceStyles.feedState}>
          <p role="status">Chưa có tin đối ứng phù hợp.</p>
        </div>
      ) : (
        <div className={marketplaceStyles.grid}>
          {load.items.map((item) => (
            <FeedCard item={item} canOpen showMatchReasons key={item.id} />
          ))}
        </div>
      )}
    </section>
  );
}

function PostDetailContent({
  client,
  id,
  viewerId,
}: {
  client: AuthApi;
  id: string;
  viewerId?: string;
}) {
  const [load, setLoad] = useState<PostLoad>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void client.getPostDetail(id, controller.signal).then(
      (post) => {
        if (!controller.signal.aborted) setLoad({ kind: 'ready', post });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) client.clearSession();
        else setLoad(postLoadError(error));
      },
    );
    return () => controller.abort();
  }, [attempt, client, id]);

  if (load.kind === 'ready') {
    return (
      <>
        <PostDetails key={viewerId} client={client} post={load.post} viewerId={viewerId} />
        {load.post.status === 'ACTIVE' && <PostMatches client={client} post={load.post} />}
      </>
    );
  }

  return (
    <>
      <h1 className={styles.heading}>Chi tiết tin đăng</h1>
      <section className={styles.card}>
        {load.kind === 'loading' ? (
          <p role="status">Đang tải tin đăng…</p>
        ) : (
          <>
            <p role="alert">{load.message}</p>
            {load.canRetry && (
              <button
                type="button"
                className={styles.secondaryAction}
                onClick={() => {
                  setLoad({ kind: 'loading' });
                  setAttempt((value) => value + 1);
                }}
              >
                Tải lại tin
              </button>
            )}
          </>
        )}
      </section>
    </>
  );
}

export function PostDetailPage({ id, client = authApi }: { id: string; client?: AuthApi }) {
  const session = useSession(client);
  const user = session?.user;
  const canReadPost = canReadMarketplacePosts(user);
  const canPublishPost = canPublishMarketplacePosts(user);
  return (
    <MarketplaceShell client={client}>
      <div className={`${styles.page} ${styles.listingPage}`}>
        <nav className={styles.listingBreadcrumb} aria-label="Vị trí hiện tại">
          <Link href="/">Trang chủ</Link>
          <span aria-hidden="true">›</span>
          <span aria-current="page">Chi tiết tin</span>
        </nav>
        {canReadPost ? (
          <PostDetailContent
            key={id}
            id={id}
            client={client}
            viewerId={canPublishPost ? user?.id : undefined}
          />
        ) : (
          <>
            <h1 className={styles.heading}>Chi tiết tin đăng</h1>
            <section className={styles.card}>
              {user?.verificationStatus === 'SUSPENDED' ? (
                <p>Tài khoản đang bị đình chỉ.</p>
              ) : (
                <>
                  <p>Chỉ sinh viên đã được xác thực mới có thể xem chi tiết tin đăng.</p>
                  <Link className={styles.backLink} href="/verification">
                    Xem hồ sơ xác thực
                  </Link>
                </>
              )}
            </section>
          </>
        )}
      </div>
    </MarketplaceShell>
  );
}
