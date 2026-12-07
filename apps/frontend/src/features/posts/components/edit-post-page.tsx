'use client';

import React from 'react';
import Link from 'next/link';
import { authApi, type AuthApi } from '../../auth/api';
import { canPublishMarketplacePosts } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import type { MyPost } from '../types';
import styles from './create-post.module.css';

export function EditPostPage({ postType, client = authApi }: { postType?: MyPost['postType']; client?: AuthApi }) {
  const session = useSession(client);
  const canManage = canPublishMarketplacePosts(session?.user);

  return (
    <MarketplaceShell client={client}>
      <div className={styles.page}>
        <Link className={styles.backLink} href="/my-posts">
          <span aria-hidden="true">‹</span> Tin của tôi
        </Link>
        <h1 className={styles.heading}>Chỉnh sửa tin</h1>
        {session && !canManage && (
          <p role="alert">Chức năng này dành cho tài khoản sinh viên đã xác thực.</p>
        )}
        {canManage && !postType && (
          <p className={styles.card}>Mở một tin từ trang Tin của tôi để xem form theo đúng loại tin.</p>
        )}
        {canManage && postType && (
          <form className={styles.columns} onSubmit={(event) => event.preventDefault()}>
            <section className={styles.card} aria-labelledby="edit-post-information">
              <h2 id="edit-post-information">{postType === 'SELL' ? 'Thông tin tin bán' : 'Thông tin tin tìm mua'}</h2>
              <div className={styles.field}>
                <label htmlFor="edit-post-title">Tiêu đề</label>
                <input id="edit-post-title" name="title" maxLength={255} />
              </div>
              <div className={styles.pairedFields}>
                <div className={styles.field}>
                  <label htmlFor="edit-post-category">Danh mục</label>
                  <select id="edit-post-category" name="categoryId" disabled>
                    <option>Chờ tải danh mục</option>
                  </select>
                </div>
                <div className={styles.field}>
                  <label htmlFor="edit-post-province">Tỉnh / Thành phố</label>
                  <input id="edit-post-province" name="province" />
                </div>
              </div>
              <div className={styles.field}>
                <label htmlFor="edit-post-description">Mô tả</label>
                <textarea id="edit-post-description" name="description" rows={6} />
              </div>
              {postType === 'SELL' ? (
                <>
                  <div className={styles.pairedFields}>
                    <div className={styles.field}>
                      <label htmlFor="edit-post-price">Giá bán (₫)</label>
                      <input id="edit-post-price" name="price" type="number" min={1} />
                    </div>
                    <div className={styles.field}>
                      <label htmlFor="edit-post-condition">Tình trạng sản phẩm</label>
                      <input id="edit-post-condition" name="condition" />
                    </div>
                  </div>
                  <label className={styles.phoneOption}>
                    <input type="checkbox" name="allowPhoneReveal" /> Cho phép xem số điện thoại
                  </label>
                </>
              ) : (
                <div className={styles.pairedFields}>
                  <div className={styles.field}>
                    <label htmlFor="edit-post-budget-min">Ngân sách tối thiểu (₫)</label>
                    <input id="edit-post-budget-min" name="budgetMin" type="number" min={0} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="edit-post-budget-max">Ngân sách tối đa (₫)</label>
                    <input id="edit-post-budget-max" name="budgetMax" type="number" min={0} />
                  </div>
                </div>
              )}
            </section>
            <section className={`${styles.card} ${styles.actions}`} aria-labelledby="edit-post-actions">
              <h2 id="edit-post-actions">Lưu nội dung</h2>
              <p id="edit-post-save-note" className={styles.hint}>
                Màn chỉnh sửa chưa kết nối API. Thông tin bạn nhập trên màn này sẽ không được lưu.
              </p>
              <button className={styles.submit} type="submit" disabled aria-describedby="edit-post-save-note">
                Lưu thay đổi
              </button>
            </section>
          </form>
        )}
      </div>
    </MarketplaceShell>
  );
}
