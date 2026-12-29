import { useRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { useModal } from './useModal';

function Menu() {
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLElement>(null);
  const { modalOpen, setModalOpen } = useModal(menu, button);

  return (
    <>
      <button ref={button} onClick={() => setModalOpen(true)}>
        Меню
      </button>
      {modalOpen && (
        <nav ref={menu}>
          <a href='#home'>Главная</a>
          <a href='#posts'>Форум</a>
        </nav>
      )}
    </>
  );
}

it.each([
  { key: 'Escape', code: 'Escape' },
  { key: 'Escape', code: '' },
  { key: '', code: 'Escape' },
])('возвращает фокус после Escape (key=$key, code=$code)', async (event) => {
  const user = userEvent.setup();
  render(<Menu />);
  const button = screen.getByRole('button', { name: 'Меню' });
  await user.click(button);

  const home = screen.getByRole('link', { name: 'Главная' });
  const forum = screen.getByRole('link', { name: 'Форум' });
  expect(home).toHaveFocus();
  await user.tab({ shift: true });
  expect(forum).toHaveFocus();
  await user.tab();
  expect(home).toHaveFocus();

  fireEvent.keyDown(home, event);
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  expect(button).toHaveFocus();
});
