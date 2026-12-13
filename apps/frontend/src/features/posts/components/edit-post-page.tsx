'use client';

import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ApiError } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { canPublishMarketplacePosts } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { marketplaceError } from '../../marketplace/api';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import {
  buildUpdatePostInput,
  formatPostAmountInput,
  formatPostAmountValue,
  POST_TITLE_LIMIT,
  postFieldNames,
  skipPostGroupingSeparator,
  validatePostForm,
  type PostAmountFieldName,
  type PostFieldErrors,
  type PostFieldName,
} from '../post-form-helpers';
import type { MyPost, PostCategory, PostDetail, PostStatus } from '../types';
import { ProvinceSelect } from './province-select';
import styles from './create-post.module.css';

type EditLoad =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; retry: boolean }
  | { kind: 'ready'; post: PostDetail; categories: PostCategory[] };

const statusLabels: Record<PostStatus, string> = {
  ACTIVE: 'Đang hiển thị',
  HIDDEN: 'Đã ẩn',
  SOLD: 'Đã bán',
  CLOSED: 'Đã đóng',
};

function FieldError({ name, errors }: { name: PostFieldName; errors: PostFieldErrors }) {
  return errors[name] ? (
    <p className={styles.fieldError} id={`${name}-error`}>
      {errors[name]}
    </p>
  ) : null;
}

function EditPostForm({
  client,
  initialPost,
  categories,
  onUpdated,
}: {
  client: AuthApi;
  initialPost: PostDetail;
  categories: PostCategory[];
  onUpdated: (post: PostDetail) => void;
}) {
  const [post, setPost] = useState(initialPost);
  const [title, setTitle] = useState(initialPost.title);
  const [categoryId, setCategoryId] = useState(initialPost.categoryId);
  const [province, setProvince] = useState(initialPost.province);
  const [description, setDescription] = useState(initialPost.description);
  const [price, setPrice] = useState(
    initialPost.postType === 'SELL' ? formatPostAmountValue(initialPost.sellDetail.price) : '',
  );
  const [condition, setCondition] = useState(
    initialPost.postType === 'SELL' ? initialPost.sellDetail.condition : '',
  );
  const [allowPhoneReveal, setAllowPhoneReveal] = useState(
    initialPost.postType === 'SELL' ? initialPost.sellDetail.allowPhoneReveal : false,
  );
  const [budgetMin, setBudgetMin] = useState(
    initialPost.postType === 'BUY_REQUEST'
      ? formatPostAmountValue(initialPost.buyRequestDetail.budgetMin)
      : '',
  );
  const [budgetMax, setBudgetMax] = useState(
    initialPost.postType === 'BUY_REQUEST'
      ? formatPostAmountValue(initialPost.buyRequestDetail.budgetMax)
      : '',
  );
  const [errors, setErrors] = useState<PostFieldErrors>({});
  const [showErrorSummary, setShowErrorSummary] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const errorSummary = useRef<HTMLElement>(null);
  const submitRequest = useRef<AbortController | null>(null);
  const focusErrors = useRef(false);
  const touchedFields = useRef(new Set<PostFieldName>());

  const isSell = post.postType === 'SELL';
  const editable = post.status === 'ACTIVE' || post.status === 'HIDDEN';
  const invalidFields = Object.entries(errors);
  const hasCurrentCategory = categories.some((category) => category.id === categoryId);

  useEffect(() => () => submitRequest.current?.abort(), []);
  useEffect(() => {
    if (!focusErrors.current) return;
    focusErrors.current = false;
    errorSummary.current?.focus();
  }, [errors]);

  function updateErrors(issues: PostFieldErrors, ...names: PostFieldName[]) {
    setErrors((current) => {
      const next = { ...current };
      for (const name of names) {
        const message = issues[name];
        if (message) next[name] = message;
        else delete next[name];
      }
      return next;
    });
  }

  function validateFields(form: HTMLFormElement, names: PostFieldName[]) {
    updateErrors(
      validatePostForm(new FormData(form), post.postType, categories, { requireImages: false }),
      ...names,
    );
  }

  function touchField(name: PostFieldName, form: HTMLFormElement | null) {
    if (submitting || !editable || !form || touchedFields.current.has(name)) return;
    touchedFields.current.add(name);
    validateFields(form, [name]);
  }

  function fieldProps(
    name: PostFieldName,
    updateValue: (value: string) => void,
    hintId?: string,
    groupAmount = false,
  ) {
    return {
      id: name,
      name,
      disabled: submitting || !editable,
      'aria-invalid': Boolean(errors[name]),
      'aria-describedby':
        [hintId, errors[name] && `${name}-error`].filter(Boolean).join(' ') || undefined,
      onBlur: (
        event: React.FocusEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
      ) => touchField(name, event.currentTarget.form),
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
      ) => {
        const input = event.currentTarget;
        if (groupAmount && input instanceof HTMLInputElement && !formatPostAmountInput(input)) return;
        const { value, form } = input;
        updateValue(value);
        setSubmitError('');
        setSavedNotice('');
        if (!value.trim()) touchedFields.current.add(name);
        const names = touchedFields.current.has(name) ? [name] : [];
        if (name === 'budgetMin' && touchedFields.current.has('budgetMax')) names.push('budgetMax');
        if (form && names.length) validateFields(form, names);
      },
    };
  }

  function amountFieldProps(
    name: PostAmountFieldName,
    value: string,
    updateValue: (value: string) => void,
  ) {
    return {
      ...fieldProps(name, updateValue, undefined, true),
      value,
      inputMode: 'decimal' as const,
      lang: 'vi',
      onKeyDown: skipPostGroupingSeparator,
    };
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitRequest.current || !editable) return;
    const fields = new FormData(event.currentTarget);
    const issues = validatePostForm(fields, post.postType, categories, { requireImages: false });
    const hasIssues = Object.keys(issues).length > 0;
    setSubmitError('');
    setSavedNotice('');
    focusErrors.current = hasIssues;
    setErrors(issues);
    if (hasIssues) {
      setShowErrorSummary(true);
      for (const name of postFieldNames) if (issues[name]) touchedFields.current.add(name);
      return;
    }

    const controller = new AbortController();
    submitRequest.current = controller;
    setSubmitting(true);
    try {
      const updated = await client.updatePost(
        post.id,
        buildUpdatePostInput(fields, post.postType),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setPost(updated);
      setTitle(updated.title);
      setCategoryId(updated.categoryId);
      setProvince(updated.province);
      setDescription(updated.description);
      if (updated.postType === 'SELL') {
        setPrice(formatPostAmountValue(updated.sellDetail.price));
        setCondition(updated.sellDetail.condition);
        setAllowPhoneReveal(updated.sellDetail.allowPhoneReveal);
      } else {
        setBudgetMin(formatPostAmountValue(updated.buyRequestDetail.budgetMin));
        setBudgetMax(formatPostAmountValue(updated.buyRequestDetail.budgetMax));
      }
      setShowErrorSummary(false);
      touchedFields.current.clear();
      setSavedNotice('Đã lưu thay đổi bài đăng.');
      onUpdated(updated);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        client.clearSession();
        return;
      }
      if (error instanceof ApiError && [400, 422].includes(error.status)) {
        const fieldErrors: PostFieldErrors = {};
        for (const issue of error.details ?? []) {
          const matched = postFieldNames.find((name) => name === issue.field);
          if (matched && issue.message) fieldErrors[matched] = issue.message;
        }
        if (Object.keys(fieldErrors).length) {
          focusErrors.current = true;
          setShowErrorSummary(true);
          for (const name of postFieldNames) if (fieldErrors[name]) touchedFields.current.add(name);
          setErrors(fieldErrors);
          return;
        }
      }
      setSubmitError(marketplaceError(error));
    } finally {
      if (submitRequest.current === controller) submitRequest.current = null;
      if (!controller.signal.aborted) setSubmitting(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit} aria-busy={submitting} noValidate>
      {showErrorSummary && invalidFields.length > 0 && (
        <section
          ref={errorSummary}
          className={styles.errorSummary}
          role="alert"
          tabIndex={-1}
          aria-labelledby="edit-post-validation-title"
        >
          <h2 id="edit-post-validation-title">Kiểm tra lại thông tin</h2>
          <ul>
            {invalidFields.map(([name, message]) => (
              <li key={name}>
                <a href={`#${name}`}>{message}</a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className={styles.columns}>
        <section className={styles.card} aria-labelledby="edit-post-information">
          <h2 id="edit-post-information">{isSell ? 'Thông tin tin bán' : 'Thông tin tin tìm mua'}</h2>
          <p className={styles.hint}>
            Trạng thái hiện tại: <strong>{statusLabels[post.status]}</strong>
          </p>
          {!editable && (
            <p className={styles.fieldError} role="alert">
              Tin ở trạng thái {statusLabels[post.status]} không thể chỉnh sửa nội dung.
            </p>
          )}

          <div className={styles.field}>
            <label htmlFor="title">Tiêu đề</label>
            <input
              {...fieldProps('title', setTitle, 'edit-post-title-count')}
              value={title}
              maxLength={POST_TITLE_LIMIT}
              required
            />
            <span className={styles.counter} id="edit-post-title-count">
              {title.length}/{POST_TITLE_LIMIT} ký tự
            </span>
            <FieldError name="title" errors={errors} />
          </div>

          <div className={styles.pairedFields}>
            <div className={styles.field}>
              <label htmlFor="categoryId">Danh mục</label>
              <select
                {...fieldProps('categoryId', setCategoryId)}
                value={hasCurrentCategory ? categoryId : ''}
                disabled={submitting || !editable || categories.length === 0}
                required
              >
                <option value="" disabled>
                  Chọn danh mục
                </option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
              <FieldError name="categoryId" errors={errors} />
            </div>
            <div className={styles.field}>
              <label id="province-label" htmlFor="province">
                Tỉnh / Thành phố
              </label>
              <ProvinceSelect
                id="province"
                value={province}
                disabled={submitting || !editable}
                invalid={Boolean(errors.province)}
                describedBy={errors.province ? 'province-error' : undefined}
                onChange={(value) => {
                  setProvince(value);
                  touchedFields.current.add('province');
                  setSubmitError('');
                  setSavedNotice('');
                  updateErrors({}, 'province');
                }}
                onLeave={(form) => touchField('province', form)}
              />
              <FieldError name="province" errors={errors} />
            </div>
          </div>

          {isSell ? (
            <fieldset className={styles.details}>
              <legend>Giá và tình trạng</legend>
              <div className={styles.pairedFields}>
                <div className={styles.field}>
                  <label htmlFor="price">Giá bán (₫)</label>
                  <input {...amountFieldProps('price', price, setPrice)} required />
                  <FieldError name="price" errors={errors} />
                </div>
                <div className={styles.field}>
                  <label htmlFor="condition">Tình trạng sản phẩm</label>
                  <input
                    {...fieldProps('condition', setCondition)}
                    value={condition}
                    maxLength={255}
                    required
                  />
                  <FieldError name="condition" errors={errors} />
                </div>
              </div>
              <label className={styles.phoneOption}>
                <input
                  type="checkbox"
                  name="allowPhoneReveal"
                  checked={allowPhoneReveal}
                  disabled={submitting || !editable}
                  onChange={(event) => {
                    setAllowPhoneReveal(event.currentTarget.checked);
                    setSubmitError('');
                    setSavedNotice('');
                  }}
                />
                Cho phép xem số điện thoại
              </label>
            </fieldset>
          ) : (
            <fieldset className={styles.details}>
              <legend>Khoảng ngân sách</legend>
              <div className={styles.pairedFields}>
                <div className={styles.field}>
                  <label htmlFor="budgetMin">Ngân sách tối thiểu (₫)</label>
                  <input {...amountFieldProps('budgetMin', budgetMin, setBudgetMin)} required />
                  <FieldError name="budgetMin" errors={errors} />
                </div>
                <div className={styles.field}>
                  <label htmlFor="budgetMax">Ngân sách tối đa (₫)</label>
                  <input {...amountFieldProps('budgetMax', budgetMax, setBudgetMax)} required />
                  <FieldError name="budgetMax" errors={errors} />
                </div>
              </div>
            </fieldset>
          )}

          <div className={`${styles.field} ${styles.descriptionField}`}>
            <label htmlFor="description">Mô tả</label>
            <textarea {...fieldProps('description', setDescription)} value={description} rows={6} required />
            <FieldError name="description" errors={errors} />
          </div>
        </section>

        <div className={styles.formAside}>
          {post.images.length > 0 && (
            <section className={styles.card} aria-labelledby="edit-post-images">
              <h2 id="edit-post-images">Ảnh hiện có ({post.images.length})</h2>
              <p className={styles.hint}>Ảnh bài đăng được giữ nguyên khi cập nhật nội dung.</p>
              <ul className={styles.imageList}>
                {post.images.map((image, index) => (
                  <li key={image.id} className={styles.imageTile}>
                    <Image
                      src={image.url}
                      width={148}
                      height={100}
                      alt={`Ảnh ${index + 1}`}
                      referrerPolicy="no-referrer"
                      unoptimized
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={`${styles.card} ${styles.actions}`} aria-labelledby="edit-post-actions">
            <h2 id="edit-post-actions">Lưu nội dung</h2>
            {savedNotice && (
              <p className={styles.successNotice} role="status">
                {savedNotice}
              </p>
            )}
            {submitError && (
              <p className={styles.fieldError} role="alert">
                {submitError}
              </p>
            )}
            <button className={styles.submit} type="submit" disabled={submitting || !editable}>
              {submitting ? 'Đang lưu…' : 'Lưu thay đổi'}
            </button>
            <Link className={styles.secondaryAction} href={`/posts/${encodeURIComponent(post.id)}`}>
              Xem chi tiết tin
            </Link>
          </section>
        </div>
      </div>
    </form>
  );
}

export function EditPostPage({
  postId,
  postType,
  client = authApi,
}: {
  postId?: string;
  postType?: MyPost['postType'];
  client?: AuthApi;
}) {
  const session = useSession(client);
  const canManage = canPublishMarketplacePosts(session?.user);
  const userId = session?.user.id;
  const [load, setLoad] = useState<EditLoad>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!canManage || !postId || !userId) return;
    const controller = new AbortController();
    setLoad({ kind: 'loading' });
    void Promise.all([
      client.getPostDetail(postId, controller.signal),
      client.listPostCategories(controller.signal),
    ]).then(
      ([post, categories]) => {
        if (controller.signal.aborted) return;
        if (post.owner && post.owner.id.toLowerCase() !== userId.toLowerCase()) {
          setLoad({
            kind: 'error',
            retry: false,
            message: 'Bạn không có quyền chỉnh sửa tin đăng này.',
          });
          return;
        }
        setLoad({ kind: 'ready', post, categories });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          client.clearSession();
          return;
        }
        setLoad({
          kind: 'error',
          retry: !(error instanceof ApiError && [400, 403, 404].includes(error.status)),
          message:
            error instanceof ApiError && [400, 404].includes(error.status)
              ? 'Không tìm thấy tin đăng cần chỉnh sửa.'
              : marketplaceError(error),
        });
      },
    );
    return () => controller.abort();
  }, [attempt, canManage, client, postId, userId]);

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
        {canManage && !postId && (
          <p className={styles.card}>
            {postType
              ? 'Mở một tin từ trang Tin của tôi để tải đúng nội dung cần chỉnh sửa.'
              : 'Mở một tin từ trang Tin của tôi để xem form theo đúng loại tin.'}
          </p>
        )}
        {canManage && postId && load.kind === 'loading' && (
          <p className={styles.card} role="status">
            Đang tải thông tin bài đăng…
          </p>
        )}
        {canManage && postId && load.kind === 'error' && (
          <section className={styles.card} role="alert">
            <p>{load.message}</p>
            {load.retry && (
              <button
                type="button"
                className={styles.secondaryAction}
                onClick={() => setAttempt((value) => value + 1)}
              >
                Thử lại
              </button>
            )}
          </section>
        )}
        {canManage && postId && load.kind === 'ready' && (
          <EditPostForm
            key={load.post.id}
            client={client}
            initialPost={load.post}
            categories={load.categories}
            onUpdated={(updated) =>
              setLoad((current) =>
                current.kind === 'ready' ? { ...current, post: updated } : current,
              )
            }
          />
        )}
      </div>
    </MarketplaceShell>
  );
}
