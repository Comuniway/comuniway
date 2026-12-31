import { useState } from 'react';
import { LuFile, LuImageOff } from 'react-icons/lu';
import Image from 'next/image';

import type { AdminMediaItem, MediaPlacement } from '@/shared/api/generated';
import { apiBaseUrl } from '@/shared/api/setup';
import { cn } from '@/shared/lib/classNames';

const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ', 'ПБ'];
const sizes = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
export function fileSize(bytes: number) {
  const unit = Math.min(
    units.length - 1,
    Math.floor(Math.log2(Math.max(bytes, 1)) / 10),
  );
  return sizes.format(bytes / 1024 ** unit) + ' ' + units[unit];
}

export const places: Record<MediaPlacement['kind'], string> = {
  avatar: 'Аватар',
  banner: 'Обложка',
  post: 'Пост',
  comment: 'Комментарий',
};
export const formats: Record<AdminMediaItem['format'], string> = {
  jpeg: 'JPEG',
  png: 'PNG',
  gif: 'GIF',
  webp: 'WebP',
  other: 'Другой файл',
};
export const states: Record<AdminMediaItem['state'], string> = {
  active: 'Используется',
  blocked: 'Заблокирован',
  quarantine: 'В карантине',
  unused: 'Без привязки',
};
export function placementLabel(place: MediaPlacement) {
  const name = places[place.kind];
  return (
    (place.kind === 'post' || place.kind === 'comment'
      ? name + ' №' + place.subjectId
      : name) +
    ' · @' +
    place.author
  );
}
export function canBlock(place: MediaPlacement) {
  return !place.detached && !place.hideId && place.kind !== 'comment';
}

export default function MediaPreview({
  id,
  other = false,
  large = false,
}: {
  id: number;
  other?: boolean;
  large?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const Icon = other ? LuFile : LuImageOff;
  return (
    <div
      className={cn(
        'bg-dark-0e relative grid w-full place-content-center overflow-hidden rounded-xl',
        large ? 'h-[min(34dvh,17rem)]' : 'aspect-[16/9]',
      )}
    >
      {other || failed ? (
        <span className='grid justify-items-center gap-2 text-xs text-slate-400'>
          <Icon size={28} aria-hidden />
          {other ? 'Файл без превью' : 'Превью недоступно'}
        </span>
      ) : (
        <Image
          fill
          unoptimized
          className='object-contain'
          src={
            apiBaseUrl.replace(/\/$/, '') + '/api/admin/media/' + id + '/image'
          }
          alt={'Изображение №' + id}
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}
