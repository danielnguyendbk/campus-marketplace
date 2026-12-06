import React from 'react';
import type { Metadata } from 'next';
import { LoginForm } from '../../../features/auth/components/login-form';

export const metadata: Metadata = {
  title: 'Đăng nhập | Campus Marketplace',
  description: 'Đăng nhập Campus Marketplace bằng email trường của bạn.',
  robots: { index: false, follow: false },
};

const reportPathPattern = /^\/reports\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

export default function LoginPage({
  searchParams,
}: {
  searchParams?: { returnTo?: string | string[] };
}) {
  const returnTo = searchParams?.returnTo;
  const match = typeof returnTo === 'string' ? reportPathPattern.exec(returnTo) : null;
  const reportId = match && match[0] === returnTo ? match[1] : undefined;
  return <LoginForm reportId={reportId} />;
}
