import type React from 'react';
import type { CreatePostInput, PostCategory, UpdatePostInput } from './types';

export const POST_TITLE_LIMIT = 255;

export const postFieldNames = [
  'title',
  'categoryId',
  'province',
  'description',
  'price',
  'condition',
  'budgetMin',
  'budgetMax',
  'images',
] as const;

export type PostFieldName = (typeof postFieldNames)[number];
export type PostAmountFieldName = 'price' | 'budgetMin' | 'budgetMax';
export type PostFieldErrors = Partial<Record<PostFieldName, string>>;
export type EditablePostType = CreatePostInput['postType'];

export function postFieldValue(fields: FormData, name: PostFieldName): string {
  return String(fields.get(name) ?? '').trim();
}

export function parsePostAmount(value: string): number {
  const normalized = value.replace(/\./g, '').replace(',', '.');
  return /^\d+(?:\.\d*)?$/.test(normalized) ? Number(normalized) : NaN;
}

export function formatPostAmountValue(amount: number): string {
  if (!Number.isFinite(amount)) return '';
  const [whole, fraction] = String(amount).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return fraction === undefined ? grouped : `${grouped},${fraction}`;
}

export function formatPostAmountInput(input: HTMLInputElement): boolean {
  const original = input.value;
  const raw = original.replace(/[.\s]/g, '');
  if (!/^\d*(?:,\d*)?$/.test(raw)) return false;

  const [whole, fraction] = raw.split(',');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const formatted = fraction === undefined ? grouped : `${grouped || '0'},${fraction}`;
  if (formatted === original) return true;

  // Match the cursor to the digits after it so that inserting a separator does not move it.
  let digitsAfter = original
    .slice(input.selectionStart ?? original.length)
    .replace(/[.\s]/g, '').length;
  let cursor = formatted.length;
  while (cursor > 0 && digitsAfter > 0) {
    cursor -= 1;
    if (formatted[cursor] !== '.') digitsAfter -= 1;
  }
  input.value = formatted;
  input.setSelectionRange(cursor, cursor);
  return true;
}

export function skipPostGroupingSeparator(event: React.KeyboardEvent<HTMLInputElement>): void {
  const { selectionStart, selectionEnd, value } = event.currentTarget;
  if (selectionStart === null || selectionStart !== selectionEnd) return;
  if (event.key === 'Backspace' && value[selectionStart - 1] === '.') {
    event.currentTarget.setSelectionRange(selectionStart - 1, selectionStart - 1);
  } else if (event.key === 'Delete' && value[selectionStart] === '.') {
    event.currentTarget.setSelectionRange(selectionStart + 1, selectionStart + 1);
  }
}

export function validatePostForm(
  fields: FormData,
  postType: EditablePostType,
  categories: PostCategory[],
  options: { imageCount?: number; requireImages?: boolean } = {},
): PostFieldErrors {
  const value = (name: PostFieldName) => postFieldValue(fields, name);
  const number = (name: PostAmountFieldName) => parsePostAmount(value(name));
  const errors: PostFieldErrors = {};

  if (!value('title')) errors.title = 'Nhập tiêu đề tin đăng.';
  else if (value('title').length > POST_TITLE_LIMIT) errors.title = 'Tiêu đề tối đa 255 ký tự.';
  if (!categories.some(({ id }) => id === value('categoryId')))
    errors.categoryId = 'Chọn một danh mục.';
  if (!value('province')) errors.province = 'Chọn tỉnh hoặc thành phố.';
  if (!value('description')) errors.description = 'Nhập mô tả tin đăng.';

  if (postType === 'SELL') {
    const price = number('price');
    if (!Number.isFinite(price) || price < 0.01) errors.price = 'Nhập giá bán từ 0,01 ₫.';
    if (!value('condition')) errors.condition = 'Nhập tình trạng sản phẩm.';
    if (options.requireImages && (options.imageCount ?? 0) === 0) {
      errors.images = 'Thêm ít nhất một ảnh sản phẩm.';
    }
  } else {
    const min = number('budgetMin');
    const max = number('budgetMax');
    if (!Number.isFinite(min) || min < 0) errors.budgetMin = 'Nhập mức ngân sách từ 0 ₫.';
    if (!Number.isFinite(max) || max < 0) errors.budgetMax = 'Nhập mức ngân sách đến từ 0 ₫.';
    else if (!errors.budgetMin && max < min)
      errors.budgetMax = 'Mức ngân sách đến phải bằng hoặc cao hơn mức bắt đầu.';
  }

  return errors;
}

export function buildUpdatePostInput(
  fields: FormData,
  postType: EditablePostType,
): UpdatePostInput {
  const common = {
    title: postFieldValue(fields, 'title'),
    categoryId: postFieldValue(fields, 'categoryId'),
    description: postFieldValue(fields, 'description'),
    province: postFieldValue(fields, 'province'),
  };
  if (postType === 'SELL') {
    return {
      ...common,
      postType,
      price: parsePostAmount(postFieldValue(fields, 'price')),
      condition: postFieldValue(fields, 'condition'),
      allowPhoneReveal: fields.has('allowPhoneReveal'),
    };
  }
  return {
    ...common,
    postType,
    budgetMin: parsePostAmount(postFieldValue(fields, 'budgetMin')),
    budgetMax: parsePostAmount(postFieldValue(fields, 'budgetMax')),
  };
}

