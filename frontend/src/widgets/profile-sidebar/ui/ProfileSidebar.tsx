import { ProfileChapterList } from './ProfileChapterList';

import { ProfileAchivements, ProfileUserInfo } from '@/entities/user';

import type { MemberProfile } from '@/shared/api/generated';

export function ProfileSidebar({
  profile,
  own = false,
}: {
  profile: MemberProfile;
  own?: boolean;
}) {
  return (
    <aside className='flex min-w-0 flex-col gap-3 max-xl:order-2 sm:flex-row sm:*:flex-1 xl:flex-col xl:gap-4 xl:*:flex-none'>
      {own && <ProfileChapterList className='hidden xl:block' />}
      <ProfileUserInfo profile={profile} />
      <ProfileAchivements achievements={profile.achievements} own={own} />
    </aside>
  );
}
