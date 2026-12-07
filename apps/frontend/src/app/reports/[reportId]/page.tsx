import React from 'react';
import type { Metadata } from 'next';
import { SellerReportPage } from '../../../features/reports/components/seller-report-page';

export const metadata: Metadata = {
  title: 'Giải trình báo cáo | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page({ params }: { params: { reportId: string } }) {
  return <SellerReportPage reportId={params.reportId} />;
}
