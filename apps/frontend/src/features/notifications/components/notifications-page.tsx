'use client';

import React, { useState } from 'react';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import styles from './notifications.module.css';

export function NotificationsPage() {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  return (
    <MarketplaceShell section="notifications">
      <div className={styles.page}>
        <h1>Thông báo</h1>
        <section className={styles.panel} aria-label="Danh sách thông báo">
          <div className={styles.toolbar}>
            <div className={styles.filters} role="group" aria-label="Lọc thông báo">
              <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                Tất cả
              </button>
              <button type="button" aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>
                Chưa đọc
              </button>
            </div>
            <button type="button" className={styles.readButton} disabled aria-describedby="notifications-note">
              Đánh dấu đã đọc
            </button>
          </div>
          <div className={styles.empty} aria-live="polite">
            <h2>{filter === 'all' ? 'Tất cả thông báo' : 'Thông báo chưa đọc'}</h2>
            <p id="notifications-note">Danh sách và thao tác đánh dấu đã đọc sẽ khả dụng khi kết nối API.</p>
          </div>
        </section>
      </div>
    </MarketplaceShell>
  );
}
