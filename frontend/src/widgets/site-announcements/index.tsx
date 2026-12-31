'use client';

import { useEffect, useRef, useState } from 'react';
import { LuBell, LuMegaphone, LuX } from 'react-icons/lu';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';

import { useViewerId } from '@/entities/session';

import {
  type SiteAnnouncement,
  siteAnnouncements,
  siteAnnouncementTrack,
} from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { Container } from '@/shared/ui';

type Message = Pick<SiteAnnouncement, 'title' | 'body' | 'placement'>;

// The preview shares only the rendering. It never writes visitor state.
export function AnnouncementView({
  message,
  close,
}: {
  message: Message;
  close?: () => void;
}) {
  const home = message.placement === 'home';
  const Icon = home ? LuMegaphone : LuBell;
  return (
    <article
      aria-label={message.title}
      className={cn(
        'relative flex min-w-0 items-start gap-3 rounded-2xl border text-left text-white sm:gap-4',
        home
          ? 'border-violet-400/30 bg-linear-to-br from-violet-950 via-violet-900/60 to-indigo-950 p-4 sm:p-6'
          : 'border-sky-300/20 bg-sky-950/85 px-4 py-3',
      )}
    >
      <span
        className={cn(
          'grid shrink-0 place-items-center',
          home
            ? 'size-10 rounded-xl bg-violet-400/20 text-violet-100 sm:size-12'
            : 'mt-1 text-sky-200',
        )}
      >
        <Icon aria-hidden size={home ? 23 : 18} />
      </span>
      <div className='grid min-w-0 grow gap-1 wrap-anywhere'>
        <h2
          className={cn(
            'font-semibold',
            home ? 'text-xl sm:text-2xl' : 'text-base text-sky-100',
          )}
        >
          {message.title}
        </h2>
        <p
          className={cn(
            'leading-6 whitespace-pre-wrap',
            home ? 'text-violet-100' : 'text-sm text-slate-200',
          )}
        >
          {message.body}
        </p>
      </div>
      {close && (
        <button
          type='button'
          onClick={close}
          aria-label={'Закрыть объявление «' + message.title + '»'}
          className='-m-2 grid size-11 shrink-0 place-items-center rounded-xl text-slate-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white'
        >
          <LuX aria-hidden size={20} />
        </button>
      )}
    </article>
  );
}

type Visit = { revision: number; visitorId: string; dismissed: boolean };
const memory = new Map<string, Visit>();
const visitKey = (item: SiteAnnouncement) => 'comuniway:notice:' + item.id;

function readVisit(item: SiteAnnouncement): Visit | undefined {
  const key = visitKey(item);
  let result = memory.get(key);
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const value = JSON.parse(raw);
      if (
        typeof value?.visitorId === 'string' &&
        typeof value.dismissed === 'boolean'
      )
        result = value;
    }
  } catch {
    /* Storage may be disabled. Keep state for this tab. */
  }
  return result?.revision === item.revision ? result : undefined;
}

function track(item: SiteAnnouncement, dismiss: boolean) {
  const key = visitKey(item);
  const old = readVisit(item);
  if (old?.dismissed || (old && !dismiss)) return;
  const visitorId = old?.visitorId ?? globalThis.crypto?.randomUUID?.() ?? '';
  const next = { revision: item.revision, visitorId, dismissed: dismiss };
  memory.set(key, next);
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* In-memory fallback. */
  }
  if (visitorId)
    void siteAnnouncementTrack({
      body: {
        id: item.id,
        revision: item.revision,
        visitorId,
        action: dismiss ? 'dismiss' : 'view',
      },
      keepalive: true,
    }).catch(() => undefined);
}

function VisibleNotice({ item }: { item: SiteAnnouncement }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(
    () => readVisit(item)?.dismissed || Date.parse(item.endsAt) <= Date.now(),
  );

  useEffect(() => {
    const element = ref.current;
    if (hidden || !element) return;
    const expires = Date.parse(item.endsAt);
    let timer: number;
    function expire() {
      const remaining = expires - Date.now();
      if (remaining <= 0) setHidden(true);
      else timer = window.setTimeout(expire, Math.min(remaining, 2147483647));
    }
    timer = window.setTimeout(
      expire,
      Math.min(Math.max(0, expires - Date.now()), 2147483647),
    );
    const sync = () => {
      if (readVisit(item)?.dismissed || Date.now() >= expires) setHidden(true);
    };
    const supported = typeof IntersectionObserver !== 'undefined';
    let visible = !supported;
    const view = () => {
      if (visible && !document.hidden && Date.now() < expires)
        track(item, false);
    };
    const observer = supported
      ? new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
          view();
        })
      : undefined;
    observer?.observe(element);
    view();
    window.addEventListener('storage', sync);
    document.addEventListener('visibilitychange', view);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('storage', sync);
      document.removeEventListener('visibilitychange', view);
    };
  }, [item, hidden]);

  if (hidden) return null;
  return (
    <div ref={ref} className='pt-3'>
      <AnnouncementView
        message={item}
        close={() => {
          setHidden(true);
          track(item, true);
        }}
      />
    </div>
  );
}

export function SiteAnnouncements() {
  const home = usePathname() === AppRouter.main;
  const viewerId = useViewerId();
  const enabled = moderationAvailable() && viewerId !== undefined;
  const feed = useQuery({
    enabled,
    queryKey: ['site-announcements', viewerId, home],
    queryFn: async ({ signal }) =>
      (
        await siteAnnouncements({
          query: { home },
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data.items,
    meta: { viewerId },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30_000,
  });
  if (!enabled || feed.isError || !feed.data?.length) return null;
  return (
    <Container className='min-w-0'>
      {feed.data.map((item) => (
        <VisibleNotice key={item.id + '-' + item.revision} item={item} />
      ))}
    </Container>
  );
}
