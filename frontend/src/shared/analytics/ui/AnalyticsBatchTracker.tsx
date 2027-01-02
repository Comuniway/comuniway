'use client';

import { useEffect } from 'react';

import type { AnalyticsVisitBatchRequest } from '../../api/generated';
import { apiBaseUrl } from '../../api/setup';
import { moderationAvailable } from '../../config/admin';
import {
  deviceType,
  IDLE_MS,
  randomId,
  touchVisit,
  type Visit,
} from '../lib/visit';

const FLUSH_MS = 60_000;
// Allow a minute for reading. A new session still requires 30 minutes idle.
const ACTIVE_MS = 60_000;

export function AnalyticsBatchTracker({
  enabled = true,
}: {
  enabled?: boolean;
}) {
  useEffect(() => {
    if (!enabled || !window.crypto?.getRandomValues) return;
    const identified = moderationAvailable(apiBaseUrl);
    const device = deviceType(navigator);
    const activeWindow = identified ? ACTIVE_MS : IDLE_MS;
    let visible = document.visibilityState === 'visible';
    let focused = document.hasFocus();
    let since = Date.now();
    let last = since;
    let lastActivity = since;
    let visit: Visit | undefined =
      identified && visible ? touchVisit(since) : undefined;
    let activeMs = 0;
    let visibleMs = 0;
    let read = false;
    let composed = false;

    // Integrate intervals on transitions rather than counting wall time in
    // hidden tabs. A minute timer does not extend an idle session.
    function advance(now: number) {
      const end = Math.min(now, lastActivity + activeWindow);
      if (visible && end > last) {
        const elapsed = Math.min(FLUSH_MS, end - last);
        visibleMs += elapsed;
        if (focused) activeMs += elapsed;
      }
      last = now;
    }

    function flush() {
      const now = Date.now();
      advance(now);
      const end = Math.min(now, lastActivity + activeWindow);
      const start = Math.max(since, end - 2 * FLUSH_MS);
      since = now;
      const duration = Math.max(0, end - start);
      const payload: AnalyticsVisitBatchRequest = {
        ...visit?.identity,
        ...(identified ? { device } : {}),
        clientBatchId: randomId(),
        activeDurationMs: Math.min(duration, activeMs),
        visibleDurationMs: Math.min(duration, visibleMs),
        isMobile: device !== 'desktop',
        hadComposeActivity: composed,
        hadReadActivity: read,
        batchStartAt: new Date(start).toISOString(),
        batchEndAt: new Date(end).toISOString(),
      };
      // Reset before the network call. visibilitychange, pagehide and React
      // cleanup can occur consecutively while the first request is pending.
      activeMs = visibleMs = 0;
      read = composed = false;
      if (
        end < start ||
        (identified && !visit) ||
        !(
          payload.visibleDurationMs ||
          payload.hadReadActivity ||
          payload.hadComposeActivity
        )
      )
        return;
      void fetch(apiBaseUrl + '/api/analytics/visit-batch', {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {
        /* Best effort; no retry with a new batch ID. */
      });
    }

    function activate() {
      if (!visible) return;
      const now = Date.now();
      const expired = now - lastActivity >= IDLE_MS;
      // Finish the old interval before updating lastActivity. Otherwise the
      // idle gap preceding the first input would be counted as active.
      if (expired || now - lastActivity >= activeWindow) {
        flush();
        last = since = now;
      }
      if (identified && (!visit || expired || now - visit.lastActive >= 1000)) {
        const next = touchVisit(now, visit);
        if (
          !expired &&
          visit &&
          next.identity.sessionId !== visit.identity.sessionId
        )
          flush();
        visit = next;
      }
      lastActivity = now;
    }
    const input = (event: Event) => {
      if (!visible) return;
      activate();
      read = true;
      const target = event.target;
      if (
        event.type === 'input' &&
        target instanceof HTMLElement &&
        target.matches('input[data-forum-compose],textarea[data-forum-compose]')
      )
        composed = true;
    };
    const focus = () => {
      advance(Date.now());
      focused = true;
      activate();
    };
    const blur = () => {
      advance(Date.now());
      focused = false;
    };
    const hide = () => {
      if (!visible) return;
      flush();
      visible = false;
    };
    const show = () => {
      if (visible || document.visibilityState !== 'visible') return;
      since = last = Date.now();
      visible = true;
      focused = document.hasFocus();
      activate();
    };
    const visibility = () =>
      document.visibilityState === 'visible' ? show() : hide();
    const events = [
      'scroll',
      'mousemove',
      'pointerdown',
      'touchstart',
      'keydown',
      'input',
      'change',
      'submit',
    ];
    for (const name of events)
      window.addEventListener(name, input, { capture: true, passive: true });
    window.addEventListener('focus', focus);
    window.addEventListener('blur', blur);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    document.addEventListener('visibilitychange', visibility);
    const timer = window.setInterval(flush, FLUSH_MS);
    return () => {
      window.clearInterval(timer);
      for (const name of events) window.removeEventListener(name, input, true);
      window.removeEventListener('focus', focus);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
      document.removeEventListener('visibilitychange', visibility);
      hide();
    };
  }, [enabled]);
  return null;
}
