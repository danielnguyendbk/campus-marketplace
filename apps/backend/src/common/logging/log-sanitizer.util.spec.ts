import { sanitizeLogMessage } from './log-sanitizer.util';

describe('sanitizeLogMessage', () => {
  it('masks database URL credentials', () => {
    const raw = 'Connection failed: postgresql://postgres.abc:SuperSecretPass123@aws-0-ap.pooler.supabase.com:6543/postgres';
    const sanitized = sanitizeLogMessage(raw);
    expect(sanitized).not.toContain('SuperSecretPass123');
    expect(sanitized).toContain('postgresql://postgres.abc:****@aws-0-ap.pooler.supabase.com:6543/postgres');
  });

  it('masks passwords, secrets, OTPs, and Bearer/JWT tokens', () => {
    const raw =
      'Auth debug password="MyPassword1!" token=abc123def otp=654321 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.signatureHere123';
    const sanitized = sanitizeLogMessage(raw);
    expect(sanitized).not.toContain('MyPassword1!');
    expect(sanitized).not.toContain('abc123def');
    expect(sanitized).not.toContain('654321');
    expect(sanitized).not.toContain('signatureHere123');
    expect(sanitized).toContain('Bearer ****');
  });

  it('returns empty string for empty input', () => {
    expect(sanitizeLogMessage('')).toBe('');
  });
});

