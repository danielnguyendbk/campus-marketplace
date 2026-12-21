import { getMailConfig } from './env.config';

describe('getMailConfig transport selection', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.MAIL_TRANSPORT;
    delete process.env.SENDGRID_API_KEY;
    process.env.NODE_ENV = 'test';
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('defaults to console outside production', () => {
    expect(getMailConfig().transport).toBe('console');
  });

  it('selects sendgrid and trims the API key', () => {
    process.env.MAIL_TRANSPORT = 'SendGrid';
    process.env.SENDGRID_API_KEY = '  SG.abc  ';
    const config = getMailConfig();
    expect(config.transport).toBe('sendgrid');
    expect(config.sendgridApiKey).toBe('SG.abc');
  });

  it('keeps sendgrid in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.MAIL_TRANSPORT = 'sendgrid';
    expect(getMailConfig().transport).toBe('sendgrid');
  });

  it('never falls back to console in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.MAIL_TRANSPORT = 'console';
    expect(getMailConfig().transport).toBe('smtp');
  });
});
