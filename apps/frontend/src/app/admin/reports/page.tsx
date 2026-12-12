import React from 'react';
import type { Metadata } from 'next';
import { AdminReportsPage } from '../../../features/marketplace/components/admin-reports-page';

export const metadata: Metadata = {
  title: 'Xử lý báo cáo | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page({ searchParams }: { searchParams: { reportId?: string | string[] } }) {
  const reportId = typeof searchParams.reportId === 'string' ? searchParams.reportId : undefined;
  return <AdminReportsPage initialReportId={reportId} />;
}
