'use client';

import { MemberOverview } from '../../MemberOverview';

import { useViewerId } from '@/entities/session';

export default function Profile() {
  return <MemberOverview id={useViewerId()} own />;
}
