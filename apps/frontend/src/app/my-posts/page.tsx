import React from 'react';
import type { Metadata } from 'next';
import { MyPostsPage } from '../../features/posts/components/my-posts-page';

export const metadata: Metadata = {
  title: 'Tin của tôi | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <MyPostsPage />;
}
