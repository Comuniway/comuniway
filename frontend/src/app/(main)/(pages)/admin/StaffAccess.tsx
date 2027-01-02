import { categoryLabel } from '@/entities/category';
import { supportCategories } from '@/entities/support';

import type { AdminCategory } from '@/shared/api/generated';

export const permissions = [
  ['reports', 'Разбор жалоб', 1],
  ['hide', 'Скрытие постов и комментариев', 1],
  ['warn', 'Предупреждения', 1],
  ['mute', 'Муты', 1],
  ['appeals', 'Разбор апелляций', 2],
  ['banTemporary', 'Временные блокировки', 2],
  ['banPermanent', 'Бессрочные блокировки', 3],
  ['categories', 'Управление разделами', 3],
  ['filters', 'Настройка фильтров', 3],
  ['supportTechnical', 'Поддержка · ' + supportCategories.technical, 1],
  ['supportAccount', 'Поддержка · ' + supportCategories.account, 1],
  ['supportIdea', 'Поддержка · ' + supportCategories.idea, 1],
  ['supportOther', 'Поддержка · ' + supportCategories.other, 1],
] as const;

export const isGlobal = (permission: string) =>
  permission === 'categories' || permission === 'filters';

export function Capabilities({
  rights,
  global = true,
}: {
  rights: string[];
  global?: boolean;
}) {
  return (
    <ul className='flex flex-wrap gap-1.5'>
      {permissions
        .filter(
          ([code]) => rights.includes(code) && (global || !isGlobal(code)),
        )
        .map(([code, label]) => (
          <li
            key={code}
            className='rounded-lg bg-violet-400/10 px-2.5 py-1 text-xs text-violet-100'
          >
            {label}
          </li>
        ))}
    </ul>
  );
}

export function Scope({
  categories,
  ids,
  global,
}: {
  categories: AdminCategory[];
  ids: number[];
  global: boolean;
}) {
  if (global) return 'Все разделы';
  return (
    categories
      .filter((c) => ids.includes(c.id))
      .map((c) => categoryLabel(c.name))
      .join(', ') || 'Нет доступных разделов'
  );
}
