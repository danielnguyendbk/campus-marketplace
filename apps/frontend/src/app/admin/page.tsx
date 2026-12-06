import React from 'react';
import type { Metadata } from 'next';
import { AdminOverviewPage } from '../../features/marketplace/components/admin-overview-page';

export const metadata: Metadata = {
  title: 'Tổng quan quản trị | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AdminOverviewPage />;
}
