import {
  type ComponentProps,
  createContext,
  type RefObject,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { AdminModal } from './AdminModal';
import { primaryButton } from './moderationModel';
import { softButton } from './userModel';

type Transition = () => void;
export type ExitGuard = ((to: Transition) => void) | null;
export const EditorGuard = createContext<RefObject<ExitGuard> | null>(null);

// Next handles modified clicks / new tabs normally. Only intercept a transition
// that would replace the current page with unsaved edits.
export function AdminLink({
  href,
  ...props
}: Omit<ComponentProps<typeof Link>, 'href'> & { href: string }) {
  const guardRef = useContext(EditorGuard);
  const router = useRouter();
  return (
    <Link
      {...props}
      href={href}
      onNavigate={(event) => {
        if (!guardRef?.current) return;
        event.preventDefault();
        guardRef.current(() => router.push(href));
      }}
    />
  );
}

export function useEditorExit(dirty: boolean, busy: boolean) {
  const guardRef = useContext(EditorGuard);
  const [destination, setDestination] = useState<Transition>();
  const request = useCallback(
    (to: Transition) => {
      if (busy) return;
      if (dirty) setDestination(() => to);
      else to();
    },
    [busy, dirty],
  );
  useLayoutEffect(() => {
    if (!dirty && !busy) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    if (guardRef) guardRef.current = request;
    window.addEventListener('beforeunload', warn);
    return () => {
      if (guardRef?.current === request) guardRef.current = null;
      window.removeEventListener('beforeunload', warn);
    };
  }, [guardRef, dirty, busy, request]);
  function stay() {
    setDestination(undefined);
  }
  function leave() {
    stay();
    destination?.();
  }
  return { pending: !!destination, request, stay, leave };
}

export function ExitPrompt({
  exit,
  busy,
  save,
}: {
  exit: ReturnType<typeof useEditorExit>;
  busy: boolean;
  save?: () => void;
}) {
  if (!exit.pending) return null;
  return (
    <AdminModal title='Выйти из редактора?' busy={busy} close={exit.stay}>
      <p>Несохранённые изменения будут потеряны.</p>
      <div className='mt-4 flex flex-wrap gap-2'>
        <button
          type='button'
          className={softButton}
          data-cancel
          disabled={busy}
          onClick={exit.stay}
        >
          Остаться
        </button>
        {save && (
          <button
            type='button'
            className={primaryButton}
            disabled={busy}
            onClick={save}
          >
            Сохранить черновик и выйти
          </button>
        )}
        <button
          type='button'
          className={softButton}
          disabled={busy}
          onClick={exit.leave}
        >
          Выйти без сохранения
        </button>
      </div>
    </AdminModal>
  );
}
