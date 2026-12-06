import React from 'react';
import type { Metadata } from 'next';
import { AdminReputationPage } from '../../../features/marketplace/components/admin-reputation-page';

export const metadata: Metadata = {
  title: 'Lịch sử uy tín | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AdminReputationPage />;
}
