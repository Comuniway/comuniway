'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';

import { MemberOverview } from '../../MemberOverview';

import { Bone, Container } from '@/shared/ui';

function UserProfile() {
  const id = useSearchParams().get('id');
  return <MemberOverview key={id} id={id} />;
}

export default function UserPage() {
  return (
    <Suspense
      fallback={
        <Container className='py-10'>
          <Bone className='h-72 rounded-2xl' />
        </Container>
      }
    >
      <UserProfile />
    </Suspense>
  );
}
