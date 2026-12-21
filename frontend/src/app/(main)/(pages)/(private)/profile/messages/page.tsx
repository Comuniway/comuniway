import AccountSection from '../../AccountSection';

import { CommentHistory } from '@/features/profile-dashboard';

export default function MessagesPage() {
  return (
    <AccountSection title='Мои комментарии'>
      <CommentHistory />
    </AccountSection>
  );
}
