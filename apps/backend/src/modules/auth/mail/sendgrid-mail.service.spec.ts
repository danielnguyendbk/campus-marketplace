import { MailConfig } from '../../../config/env.config';
import {
  parseMailAddress,
  SENDGRID_MAIL_SEND_URL,
  SendgridMailService,
} from './sendgrid-mail.service';

describe('SendgridMailService', () => {
  const baseConfig: MailConfig = {
    transport: 'sendgrid',
    from: 'Campus Marketplace <no-reply@campus.local>',
    smtpPort: 587,
    smtpSecure: false,
    sendgridApiKey: 'SG.test-key',
  };
  const fetchMock = jest.fn();
  const originalFetch = global.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('posts the OTP email to the SendGrid v3 API with inline CID images', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 202 }));
    const service = new SendgridMailService(baseConfig);

    await service.sendOtpEmail({
      to: 'student@ptithcm.edu.vn',
      code: '482910',
      expiresInSeconds: 600,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(SENDGRID_MAIL_SEND_URL);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer SG.test-key');

    const body = JSON.parse(init.body);
    expect(body.personalizations).toEqual([{ to: [{ email: 'student@ptithcm.edu.vn' }] }]);
    expect(body.from).toEqual({ email: 'no-reply@campus.local', name: 'Campus Marketplace' });
    expect(body.subject).toBe('[Campus Marketplace] Mã xác thực OTP email sinh viên');
    expect(body.content[0].type).toBe('text/plain');
    expect(body.content[0].value).toContain('482910');
    expect(body.content[0].value).toContain('10 phút');
    expect(body.content[1].type).toBe('text/html');
    expect(body.content[1].value).toContain('cid:sender-avatar');
    expect(body.attachments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ content_id: 'sender-avatar', type: 'image/png', disposition: 'inline' }),
        expect.objectContaining({ content_id: 'illust-left', type: 'image/jpeg' }),
        expect.objectContaining({ content_id: 'illust-right', type: 'image/jpeg' }),
      ]),
    );
    expect(body.attachments[0].content.length).toBeGreaterThan(0);
  });

  it('throws with SendGrid error details when the API rejects the request', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ errors: [{ field: 'from', message: 'The from address does not match a verified Sender Identity.' }] }),
        { status: 403, statusText: 'Forbidden' },
      ),
    );
    const service = new SendgridMailService(baseConfig);

    await expect(
      service.sendOtpEmail({ to: 'student@ptithcm.edu.vn', code: '111111', expiresInSeconds: 600 }),
    ).rejects.toThrow('HTTP 403: from: The from address does not match a verified Sender Identity.');
  });

  it('refuses to send when SENDGRID_API_KEY is missing', async () => {
    const service = new SendgridMailService({ ...baseConfig, sendgridApiKey: undefined });

    await expect(
      service.sendOtpEmail({ to: 'student@ptithcm.edu.vn', code: '111111', expiresInSeconds: 600 }),
    ).rejects.toThrow('SENDGRID_API_KEY is not configured.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('parseMailAddress', () => {
  it('parses display-name addresses, quoted names and bare emails', () => {
    expect(parseMailAddress('Campus Marketplace <no-reply@x.vn>')).toEqual({
      email: 'no-reply@x.vn',
      name: 'Campus Marketplace',
    });
    expect(parseMailAddress('"Campus" <a@x.vn>')).toEqual({ email: 'a@x.vn', name: 'Campus' });
    expect(parseMailAddress(' a@x.vn ')).toEqual({ email: 'a@x.vn' });
  });
});
