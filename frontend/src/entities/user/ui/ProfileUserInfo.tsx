import { RoleBadge } from './RoleBadge';

import type { MemberProfile } from '@/shared/api/generated';
import { safeFormatDate } from '@/shared/lib/helpers/safeFormatDate';
import { Tile } from '@/shared/ui';

export function ProfileUserInfo({ profile }: { profile: MemberProfile }) {
  const { author, city, country, website, createdAt, lastActivity } = profile;
  const location = [city, country].filter(Boolean).join(', ');
  return (
    <Tile className='grid min-w-0 content-start gap-5 wrap-anywhere'>
      <h3 className='text-lg font-bold'>Информация</h3>
      <dl className='[&_dt]:text-gray-9e grid gap-y-4 [&_dd]:mt-1.5 [&_dd]:font-medium'>
        <div>
          <dt>Роль</dt>
          <dd>
            <RoleBadge role={author.role} />
          </dd>
        </div>
        {createdAt && (
          <div>
            <dt>На форуме с</dt>
            <dd>
              <time dateTime={createdAt}>{safeFormatDate(createdAt)}</time>
            </dd>
          </div>
        )}
        <div>
          <dt>Последняя активность</dt>
          <dd>
            {lastActivity ? (
              <time dateTime={lastActivity}>
                {safeFormatDate(lastActivity)}
              </time>
            ) : (
              'Пока нет публикаций и комментариев'
            )}
          </dd>
        </div>
        {website && /^https?:\/\//i.test(website) && (
          <div>
            <dt>Веб-сайт</dt>
            <dd>
              <a
                href={website}
                target='_blank'
                rel='noreferrer noopener nofollow'
                className='text-purple-86 hover:underline'
              >
                {website}
              </a>
            </dd>
          </div>
        )}
        {location && (
          <div>
            <dt>Местоположение</dt>
            <dd>{location}</dd>
          </div>
        )}
      </dl>
    </Tile>
  );
}
