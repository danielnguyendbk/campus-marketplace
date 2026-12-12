import React from 'react';
import type { Metadata } from 'next';
import { MyReportsPage } from '../../features/reports/components/my-reports-page';

export const metadata: Metadata = {
  title: 'Báo cáo của tôi | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page({ searchParams }: { searchParams: { reportId?: string | string[] } }) {
  const reportId = typeof searchParams.reportId === 'string' ? searchParams.reportId : undefined;
  return <MyReportsPage initialReportId={reportId} />;
}
