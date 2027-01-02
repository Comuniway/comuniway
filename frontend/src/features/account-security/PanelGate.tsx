'use client';
import { Activity, type ReactNode, useEffect, useRef, useState } from 'react';
import { LuShieldCheck } from 'react-icons/lu';

import { FactorForm, minorAction } from '@/entities/account-protection';
import { type ActionIntent, actionIntent } from '@/entities/account-protection';
import { useLogoutMutation } from '@/entities/session';

import {
  type AccountSecurityState,
  authSecurityActivity,
  authSecurityGet,
} from '@/shared/api/generated';
import { client } from '@/shared/api/generated/client.gen';
import { securityReason } from '@/shared/lib/helpers/securityMessage';
import { FormDialog } from '@/shared/ui';

type Decision = boolean | string;
type Screen = 'checking' | 'offline' | 'setup' | 'open' | 'locked';

function Card({ children }: { children: ReactNode }) {
  return (
    <section className='mx-auto my-10 grid w-[calc(100%-2rem)] max-w-lg min-w-0 gap-4 rounded-2xl border border-white/10 bg-[#1b1d2b] p-5 text-white sm:my-16 sm:p-8'>
      <h1 className='flex items-center gap-3 text-xl font-bold'>
        <LuShieldCheck
          aria-hidden
          className='shrink-0 text-violet-300'
          size={25}
        />
        Безопасность админки
      </h1>
      {children}
    </section>
  );
}

export function PanelGate({ children }: { children: ReactNode }) {
  const [screen, setScreen] = useState<Screen>('checking');
  const [generation, setGeneration] = useState(0);
  const [enabled, setEnabled] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [staff, setStaff] = useState(false);
  const [ask, setAsk] = useState<ActionIntent | 'window'>();
  const [inviteRequired, setInviteRequired] = useState(false);
  const [recheck, setRecheck] = useState(false);
  const mounted = useRef(false);
  const session = useRef<string | undefined>(undefined);
  const idle = useRef(0);
  const proof = useRef(0);
  const decision = useRef<((accepted: Decision) => void) | undefined>(
    undefined,
  );
  const logout = useLogoutMutation();
  function closeProof(accepted: Decision) {
    decision.current?.(accepted);
    decision.current = undefined;
    setAsk(undefined);
  }
  function unlock(v: AccountSecurityState) {
    const handle = v.sessions.find((d) => d.current)?.handle;
    if (session.current && handle !== session.current) {
      window.location.reload();
      return;
    }
    session.current = handle;
    setEnabled(v.enabled);
    setHasKey(!!v.keys?.length);
    setStaff(!!v.staffRequired);
    setInviteRequired(v.inviteRequired);
    idle.current = Date.now() + v.adminSeconds * 1000;
    proof.current = Date.now() + v.confirmSeconds * 1000;
    setScreen(
      (v.mandatory || v.staffRequired) && (!v.enabled || v.inviteRequired)
        ? 'setup'
        : v.adminSeconds > 0
          ? 'open'
          : 'locked',
    );
  }
  useEffect(() => {
    const controller = new AbortController();
    mounted.current = true;
    authSecurityGet({
      signal: controller.signal,
      cache: 'no-store',
      throwOnError: true,
    })
      .then(({ data }) => {
        if (!controller.signal.aborted) unlock(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setScreen('offline');
      });
    return () => {
      mounted.current = false;
      controller.abort();
      decision.current?.(false);
      decision.current = undefined;
    };
  }, [generation]);
  useEffect(() => {
    if (screen !== 'open') return;
    let active = true;
    let sent = 0;
    function lock() {
      if (!active) return;
      closeProof(false);
      setScreen('locked');
    }
    function check() {
      if (Date.now() >= idle.current) lock();
    }
    function touch(event: Event) {
      const now = Date.now();
      if (
        !event.isTrusted ||
        document.visibilityState !== 'visible' ||
        !document.hasFocus()
      )
        return;
      if (now >= idle.current) {
        lock();
        return;
      }
      if (now - sent < 30000) return;
      sent = now;
      void authSecurityActivity({ throwOnError: true })
        .then(() => {
          if (active) idle.current = Math.max(idle.current, now + 900000);
        })
        .catch((e: unknown) => {
          if (securityReason(e) === 'admin_reauth') lock();
        });
    }
    const timer = window.setInterval(check, 1000);
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    events.forEach((key) =>
      window.addEventListener(key, touch, { passive: true }),
    );
    document.addEventListener('visibilitychange', check);
    const before = client.interceptors.request.use(async (request) => {
      const intent = await actionIntent(request);
      if (!intent) return request;
      if (Date.now() >= idle.current) {
        lock();
        throw new Error('admin_reauth');
      }
      if (intent === 'window' && proof.current > Date.now() + 2000)
        return request;
      if (decision.current) throw new Error('admin_step_up');
      const accepted = await new Promise<Decision>((resolve) => {
        decision.current = resolve;
        setAsk(intent);
      });
      if (
        !active ||
        !accepted ||
        request.signal.aborted ||
        Date.now() >= idle.current
      )
        throw new Error('admin_step_up');
      if (intent !== 'window') {
        if (typeof accepted !== 'string')
          throw new Error('action_proof_required');
        request.headers.set('X-Action-Proof', accepted);
      }
      return request;
    });
    const after = client.interceptors.response.use(async (response) => {
      if (response.status === 403) {
        const data: unknown = await response
          .clone()
          .json()
          .catch(() => null);
        if (
          ['admin_reauth', 'admin_step_up', 'mfa_mandatory'].includes(
            securityReason(data),
          )
        ) {
          if (securityReason(data) === 'admin_step_up') proof.current = 0;
          lock();
        }
      }
      return response;
    });
    return () => {
      active = false;
      window.clearInterval(timer);
      events.forEach((key) => window.removeEventListener(key, touch));
      document.removeEventListener('visibilitychange', check);
      client.interceptors.request.eject(before);
      client.interceptors.response.eject(after);
      decision.current?.(false);
      decision.current = undefined;
    };
  }, [screen]);

  async function confirmed(token?: string) {
    setRecheck(true);
    try {
      const { data } = await authSecurityGet({
        cache: 'no-store',
        throwOnError: true,
      });
      if (!mounted.current) return;
      const unmodified =
        !!session.current &&
        session.current === data.sessions.find((v) => v.current)?.handle;
      closeProof(
        unmodified &&
          data.adminSeconds > 0 &&
          (token || data.confirmSeconds > 0),
      );
      unlock(data);
    } catch {
      if (mounted.current) {
        closeProof(false);
        setScreen('offline');
      }
    } finally {
      if (mounted.current) setRecheck(false);
    }
  }

  const exit = (
    <button
      className={minorAction}
      disabled={logout.isPending}
      onClick={() => logout.mutate({ all: false })}
      type='button'
    >
      Выйти из аккаунта
    </button>
  );
  if (screen === 'checking')
    return (
      <Card>
        <p role='status'>Проверяем сеанс…</p>
      </Card>
    );
  if (screen === 'offline')
    return (
      <Card>
        <p role='alert'>Не удалось проверить сеанс.</p>
        <button
          className={minorAction}
          onClick={() => setGeneration((v) => v + 1)}
        >
          Повторить проверку
        </button>
        {exit}
      </Card>
    );
  if (screen === 'setup')
    return (
      <Card>
        <p className='text-sm leading-6 text-slate-300'>
          {staff
            ? 'Для работы в команде подключите двухфакторную аутентификацию. Обычный форум доступен и без неё.'
            : 'Для главного администратора обязательна двухфакторная аутентификация.'}
          Настройте её перед первым входом в панель.
        </p>
        <FactorForm
          enabled={enabled}
          inviteRequired={inviteRequired}
          action='setup'
          onDone={() => {
            setScreen('checking');
            setGeneration((v) => v + 1);
          }}
        />
        {exit}
      </Card>
    );
  return (
    <>
      {screen === 'locked' && (
        <Card>
          <p role='status' className='text-sm text-slate-300'>
            Время доступа к панели истекло. Подтвердите личность, чтобы
            продолжить.
          </p>
          <FactorForm enabled={enabled} action='confirm' onDone={confirmed} />
          {exit}
        </Card>
      )}
      <Activity mode={screen === 'open' ? 'visible' : 'hidden'}>
        {children}
      </Activity>
      {ask && screen === 'open' && (
        <FormDialog
          title='Подтверждение важного действия'
          busy={recheck}
          close={() => closeProof(false)}
        >
          <FactorForm
            enabled={enabled}
            action='confirm'
            hasKey={hasKey}
            intent={ask === 'window' ? undefined : ask}
            onCancel={() => closeProof(false)}
            onDone={confirmed}
          />
        </FormDialog>
      )}
    </>
  );
}
