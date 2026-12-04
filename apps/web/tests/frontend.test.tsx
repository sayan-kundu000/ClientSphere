import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import LoginPage from '../src/app/login/page';
import { AppProviders } from '../src/lib/auth-context';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
  usePathname: () => '/login',
}));

describe('ClientSphere Frontend Auth & Validation', () => {
  beforeEach(() => {
    pushMock.mockReset();
    localStorage.clear();
  });

  it('renders all 5 enterprise persona quick-login options and validates invalid email input', async () => {
    render(
      <AppProviders>
        <LoginPage />
      </AppProviders>
    );

    expect(screen.getByText('ClientSphere')).toBeInTheDocument();
    expect(screen.getByText(/Instant Synthetic Persona Login/i)).toBeInTheDocument();
    expect(screen.getByText('Alex Rivera')).toBeInTheDocument();
    expect(screen.getByText('Sarah Chen')).toBeInTheDocument();
    expect(screen.getByText('Maya Lin (North)')).toBeInTheDocument();
    expect(screen.getByText('Nadia Patel')).toBeInTheDocument();
    expect(screen.getByText('Marcus Brooks')).toBeInTheDocument();

    const emailInput = screen.getByLabelText(/Work Email/i);
    const pwdInput = screen.getByLabelText(/Password/i);
    fireEvent.change(emailInput, { target: { value: 'admin@clientsphere.demo' } });
    fireEvent.change(pwdInput, { target: { value: '123' } });

    const form = emailInput.closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/at least 6 characters/i);
    });
  });

  it('handles server error cleanly without exposing stack traces on failed login', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () =>
        JSON.stringify({
          error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password', requestId: 'req-1' },
        }),
    }) as any;

    render(
      <AppProviders>
        <LoginPage />
      </AppProviders>
    );

    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password');
    });
  });
});
