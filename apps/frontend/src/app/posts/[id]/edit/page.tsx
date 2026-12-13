import React from 'react';
import type { Metadata } from 'next';
import { EditPostPage } from '../../../../features/posts/components/edit-post-page';

export const metadata: Metadata = {
  title: 'Chỉnh sửa tin | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { type?: string | string[] };
}) {
  const type = searchParams.type;
  const postType = type === 'SELL' || type === 'BUY_REQUEST' ? type : undefined;
  return <EditPostPage key={`${params.id}:${postType ?? ''}`} postId={params.id} postType={postType} />;
}
