import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConversationThread,
  type ConversationView,
  type SendDraft,
} from '../features/chat/components/conversation-thread';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/messages',
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const conversation: ConversationView = {
  id: 'focus-conversation',
  participant: 'Người bán kiểm thử',
  status: 'OPEN',
  listing: { title: 'Bàn học', price: 100000, condition: 'Còn tốt', status: 'ACTIVE' },
  messages: [],
};

describe('Chat composer while a live send is in flight', () => {
  it('keeps the textarea enabled and focused across an async send', async () => {
    let finishSend: () => void = () => undefined;
    const onSend = vi.fn<SendDraft>(
      (_text, _file, markSent) =>
        new Promise<void>((resolve) => {
          finishSend = () => {
            markSent('text');
            resolve();
          };
        }),
    );
    render(
      <ConversationThread
        userId="focus-user"
        conversation={conversation}
        onSend={onSend}
        demo={false}
      />,
    );

    const input = screen.getByRole('textbox', { name: 'Tin nhắn của bạn' });
    input.focus();
    fireEvent.change(input, { target: { value: 'Còn bán không?' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSend).toHaveBeenCalledTimes(1);
    const sendingButton = await screen.findByRole('button', { name: 'Đang gửi…' });
    expect(sendingButton).toBeDisabled();
    expect(input).toBeEnabled();
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveFocus();

    // A second Enter while sending must not submit twice.
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(1);

    await act(async () => finishSend());

    await waitFor(() => expect(screen.getByRole('button', { name: 'Gửi' })).toBeInTheDocument());
    expect(input).toBeEnabled();
    expect(input).not.toHaveAttribute('readonly');
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
  });

  it('returns focus to the textarea after sending with the Gửi button', async () => {
    let finishSend: () => void = () => undefined;
    const onSend: SendDraft = () =>
      new Promise<void>((resolve) => {
        finishSend = resolve;
      });
    render(
      <ConversationThread
        userId="focus-user"
        conversation={conversation}
        onSend={onSend}
        demo={false}
      />,
    );

    const input = screen.getByRole('textbox', { name: 'Tin nhắn của bạn' });
    fireEvent.change(input, { target: { value: 'Xin chào' } });
    const button = screen.getByRole('button', { name: 'Gửi' });
    button.focus();
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'Đang gửi…' });
    await act(async () => finishSend());

    await waitFor(() => expect(input).toHaveFocus());
  });
});
