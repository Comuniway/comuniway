'use client';

import { ProfileLoader } from '../../MemberOverview';
import AccountSection from '../AccountSection';

import { useViewerId } from '@/entities/session';
import { ProfileAchivements } from '@/entities/user';

export default function AwardPage() {
  const id = useViewerId();
  return (
    <AccountSection title='Достижения'>
      <ProfileLoader id={id}>
        {(profile) => (
          <ProfileAchivements achievements={profile.achievements} own details />
        )}
      </ProfileLoader>
    </AccountSection>
  );
}
