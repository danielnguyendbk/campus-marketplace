import React from 'react';
import type { Metadata } from 'next';
import { PurchasesPage } from '../../features/posts/components/purchases-page';

export const metadata: Metadata = {
  title: 'Đồ đã mua | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <PurchasesPage />;
}
