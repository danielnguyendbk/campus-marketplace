'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { authApi, type AuthApi } from '../../auth/api';
import { useSession } from '../../auth/use-session';
import { canPublishMarketplacePosts, canReadMarketplacePosts } from '../../auth/types';
import { AuthModeNotice } from '../../auth/components/auth-mode-notice';
import { ConversationPicker } from '../../chat/components/conversation-picker';
import chatStyles from '../../chat/components/chat.module.css';
import styles from '../marketplace.module.css';

const iconPaths = {
  campus: 'M2 10l10-5 10 5-10 5-10-5zm4 2v5l6 3 6-3v-5m4-2v7',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zm5-2 4.5 4.5',
  message: 'M5 17l-1 3 4-1a8 8 0 1 0-3-2z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 6-2 7-2 9h16c0-2-2-3-2-9zm-8 12h4',
  home: 'm3 10 9-7 9 7v10h-6v-6H9v6H3z',
  bag: 'M4 8h16l1 13H3L4 8zm4 0V6a4 4 0 0 1 8 0v2',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3 5h6m-6 4h6m-6 4h3',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20v-2a8 5 0 0 1 16 0v2',
  down: 'm7 10 5 5 5-5',
};

const adminSections = [
  { href: '/admin', label: 'Tổng quan', icon: 'home' },
  { href: '/admin/verifications', label: 'Xét duyệt hồ sơ', icon: 'list' },
  { href: '/admin/users', label: 'Quản lý tài khoản', icon: 'person' },
  { href: '/admin/reports', label: 'Xử lý báo cáo', icon: 'message' },
  { href: '/admin/reputation', label: 'Lịch sử uy tín', icon: 'list' },
  { href: '/admin/audit-logs', label: 'Nhật ký kiểm toán', icon: 'list' },
  { href: '/notifications', label: 'Thông báo', icon: 'bell' },
] as const;

function HeaderIcon({ name }: { name: keyof typeof iconPaths }) {
  return (
    <svg
      className={styles.headerIcon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={iconPaths[name]} />
    </svg>
  );
}

export function MarketplaceShell({
  children,
  banner,
  client = authApi,
  isHome = false,
  adminArea = false,
  section,
  searchQuery = '',
}: {
  children: React.ReactNode;
  banner?: React.ReactNode;
  client?: AuthApi;
  isHome?: boolean;
  adminArea?: boolean;
  section?:
    | 'search'
    | 'SELL'
    | 'BUY_REQUEST'
    | 'profile'
    | 'verification'
    | 'messages'
    | 'reports'
    | 'my-posts'
    | 'purchases'
    | 'notifications';
  searchQuery?: string;
}) {
  const session = useSession(client);
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    // During hydration useSession reports the server snapshot (null) even when a session was
    // restored from localStorage, so check the live session before bouncing to /login.
    if (!session && !client.getSession()) router.replace('/login');
  }, [session, router, client]);
  if (!session)
    return (
      <main className={styles.checking}>
        <p role="status">Đang kiểm tra phiên đăng nhập…</p>
        <Link href="/login">Đến trang đăng nhập</Link>
      </main>
    );

  const isAdmin = session.user.role === 'ADMIN';
  const inAdminArea = adminArea && isAdmin;
  const isMyPosts = section === 'my-posts';
  const canDiscover = canReadMarketplacePosts(session.user);
  const canPublish = canPublishMarketplacePosts(session.user);
  const profilePath =
    session.user.verificationStatus === 'APPROVED' && !isAdmin ? '/profile' : '/verification';
  const initials = session.user.displayName
    .trim()
    .split(/\s+/)
    .map((word) => word[0])
    .slice(-2)
    .join('')
    .toLocaleUpperCase('vi');
  function signOut() {
    client.clearSession();
    router.replace('/login');
  }
  const brand = (
    <Link
      href={inAdminArea ? '/admin' : '/'}
      className={styles.brand}
      aria-label={inAdminArea ? 'Campus Marketplace — Quản trị' : 'Campus Marketplace — Trang chủ'}
    >
      <span className={styles.brandMark} aria-hidden="true">
        <HeaderIcon name="campus" />
      </span>
      <span>
        Campus<small>Marketplace</small>
      </span>
    </Link>
  );
  const account = (
    <div className={styles.account}>
      <span className={styles.adminInitials} aria-hidden="true">{initials}</span>
      <span>{session.user.displayName}</span>
      <button type="button" onClick={signOut}>
        Đăng xuất
      </button>
    </div>
  );
  const content = (
    <>
      <AuthModeNotice mode={client.mode} />
      {children}
    </>
  );
  const contentClassName = isMyPosts ? `${styles.content} ${styles.myPostsContent}` : styles.content;

  if (inAdminArea) {
    const activeSection = adminSections.find((item) => item.href === pathname);
    return (
      <div className={`${styles.shell} ${styles.adminLayout}`}>
        <aside className={styles.adminSidebar}>
          {brand}
          <nav className={styles.adminNavigation} aria-label="Điều hướng quản trị">
            {adminSections.map(({ href, label, icon }) => (
              <Link href={href} key={href} aria-current={activeSection?.href === href ? 'page' : undefined}>
                <HeaderIcon name={icon} />
                {label}
              </Link>
            ))}
          </nav>
          <Link className={styles.marketplaceReturn} href="/">
            <span aria-hidden="true">←</span>
            Xem Marketplace
          </Link>
        </aside>
        <div className={styles.adminPage}>
          <header className={styles.adminTopbar}>
            <p className={styles.adminBreadcrumb}>
              <span>Quản trị</span>
              {activeSection && (
                <>
                  <span aria-hidden="true">/</span>
                  <span>{activeSection.label}</span>
                </>
              )}
            </p>
            {account}
          </header>
          <main className={styles.adminContent}>{content}</main>
        </div>
      </div>
    );
  }

  if (section === 'messages') {
    return (
      <div className={`${styles.shell} ${chatStyles.workspace}`}>
        <header className={chatStyles.inboxTopbar}>
          {brand}
          <Link href="/" className={chatStyles.marketplaceLink}>Về Marketplace</Link>
        </header>
        <main className={chatStyles.workspaceMain}>{content}</main>
      </div>
    );
  }

  return (
    <div className={styles.shell}>
      <header className={`${styles.header} ${chatStyles.pickerHost}`}>
        <div className={styles.headerInner}>
          {brand}
          <form
            action="/search"
            method="get"
            role="search"
            className={styles.headerSearch}
            onSubmit={(event) => {
              event.preventDefault();
              if (!canDiscover) return;
              const query = String(new FormData(event.currentTarget).get('q') ?? '').trim();
              router.push(query ? `/search?${new URLSearchParams({ q: query })}` : '/search');
            }}
          >
            <HeaderIcon name="search" />
            <input
              key={searchQuery}
              name="q"
              type="search"
              aria-label="Tìm tin đăng"
              defaultValue={searchQuery}
              placeholder="Tìm laptop, giáo trình, xe đạp…"
              disabled={!canDiscover}
            />
            <button type="submit" disabled={!canDiscover}>
              Tìm kiếm
            </button>
          </form>
          <div className={styles.headerActions}>
            {canPublish ? (
              <ConversationPicker
                key={session.user.id}
                userId={session.user.id}
                client={client}
                icon={<HeaderIcon name="message" />}
              />
            ) : (
              <button
                className={styles.headerUnavailable}
                type="button"
                disabled
                title="Tin nhắn dành cho sinh viên đã xác thực"
              >
                <HeaderIcon name="message" /> Tin nhắn
              </button>
            )}
            <Link
              href="/notifications"
              className={styles.notificationLink}
              aria-label="Thông báo"
              aria-current={section === 'notifications' ? 'page' : undefined}
            >
              <HeaderIcon name="bell" /> <span>Thông báo</span>
            </Link>
            {!isMyPosts && canPublish && (
              <Link href="/posts/new" className={styles.publishLink} aria-label="Đăng tin">
                <span className={styles.publishMark} aria-hidden="true">+</span>
                <span className={styles.publishLabel}>Đăng tin</span>
              </Link>
            )}
            <details
              className={styles.accountMenu}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || !event.currentTarget.open) return;
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus();
              }}
            >
              <summary aria-label={`Tài khoản ${session.user.displayName}`}>
                <span className={styles.accountAvatar} aria-hidden="true">
                  {initials || 'CM'}
                </span>
                <HeaderIcon name="down" />
              </summary>
              <div className={styles.accountPanel}>
                <strong>{session.user.displayName}</strong>
                <Link href={isAdmin ? '/admin' : profilePath}>
                  {isAdmin ? 'Khu vực quản trị' : 'Hồ sơ tài khoản'}
                </Link>
                {client.mode === 'live' && canPublish && (
                  <Link href="/reports" aria-current={section === 'reports' ? 'page' : undefined}>
                    Báo cáo của tôi
                  </Link>
                )}
                <button type="button" onClick={signOut}>
                  Đăng xuất
                </button>
              </div>
            </details>
          </div>
          <nav className={styles.navigation} aria-label="Điều hướng chính">
            <Link
              href="/"
              aria-current={isHome ? 'page' : section === 'search' ? 'location' : undefined}
            >
              <HeaderIcon name="home" /> Khám phá
            </Link>
            {(['SELL', 'BUY_REQUEST'] as const).map((type) => {
              const icon = type === 'SELL' ? 'bag' : 'search';
              const label = type === 'SELL' ? 'Đồ đang bán' : 'Tin tìm mua';
              return canDiscover ? (
                <Link
                  key={type}
                  href={`/search?type=${type}`}
                  aria-current={section === type ? 'page' : undefined}
                >
                  <HeaderIcon name={icon} /> {label}
                </Link>
              ) : (
                <span key={type} aria-disabled="true">
                  <HeaderIcon name={icon} /> {label}
                </span>
              );
            })}
            {client.mode === 'live' && canPublish ? (
              <Link href="/my-posts" aria-current={isMyPosts ? 'page' : undefined}>
                <HeaderIcon name="list" /> Tin của tôi
              </Link>
            ) : (
              <span aria-disabled="true" title="Tin của tôi dành cho sinh viên đã xác thực trong chế độ live">
                <HeaderIcon name="list" /> Tin của tôi
              </span>
            )}
            {canPublish && (
              <Link href="/purchases" aria-current={section === 'purchases' ? 'page' : undefined}>
                <HeaderIcon name="receipt" /> Đồ đã mua
              </Link>
            )}
            {isAdmin ? (
              <Link href="/admin">
                <HeaderIcon name="person" /> Quản trị
              </Link>
            ) : (
              <Link
                href={profilePath}
                aria-current={
                  section === 'profile' || section === 'verification' ? 'page' : undefined
                }
              >
                <HeaderIcon name="person" />{' '}
                {profilePath === '/profile' ? 'Hồ sơ' : 'Hồ sơ xác thực'}
              </Link>
            )}
          </nav>
        </div>
      </header>
      {banner ? (
        <main>
          {banner}
          <div className={contentClassName}>{content}</div>
        </main>
      ) : (
        <main className={contentClassName}>{content}</main>
      )}
    </div>
  );
}
