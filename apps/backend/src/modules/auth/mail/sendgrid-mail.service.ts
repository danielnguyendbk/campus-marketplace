import * as fs from 'fs';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { MailConfig } from '../../../config/env.config';
import { MAIL_CONFIG } from '../auth.types';
import { MailService } from './mail.service';
import { buildOtpEmail, resolveMailAssetsDir } from './otp-email.template';

export const SENDGRID_MAIL_SEND_URL = 'https://api.sendgrid.com/v3/mail/send';
const SENDGRID_TIMEOUT_MS = 10_000;

interface EmailAddress {
  email: string;
  name?: string;
}

/** Parses `Name <email@host>` or a bare `email@host` into SendGrid's address shape. */
export const parseMailAddress = (raw: string): EmailAddress => {
  const value = raw.trim();
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(value);
  if (match) {
    const name = match[1].trim();
    return name ? { email: match[2].trim(), name } : { email: match[2].trim() };
  }
  return { email: value };
};

/**
 * Sends mail through the SendGrid v3 Web API over HTTPS (port 443).
 * Used where outbound SMTP ports (25/465/587) are blocked, e.g. Render free web services.
 */
@Injectable()
export class SendgridMailService extends MailService {
  private readonly logger = new Logger(SendgridMailService.name);
  private readonly assetsDir: string;

  constructor(@Inject(MAIL_CONFIG) private readonly config: MailConfig) {
    super();
    this.assetsDir = resolveMailAssetsDir();
    if (!config.sendgridApiKey) {
      this.logger.error('MAIL_TRANSPORT=sendgrid but SENDGRID_API_KEY is not set; OTP emails will fail.');
    }
  }

  async sendOtpEmail(params: {
    to: string;
    code: string;
    expiresInSeconds: number;
  }): Promise<void> {
    if (!this.config.sendgridApiKey) {
      throw new Error('SENDGRID_API_KEY is not configured.');
    }

    const email = buildOtpEmail({
      code: params.code,
      expiresInSeconds: params.expiresInSeconds,
      assetsDir: this.assetsDir,
    });

    const payload = {
      personalizations: [{ to: [{ email: params.to }] }],
      from: parseMailAddress(this.config.from),
      subject: email.subject,
      // SendGrid requires text/plain to precede text/html.
      content: [
        { type: 'text/plain', value: email.text },
        { type: 'text/html', value: email.html },
      ],
      attachments: email.inlineImages.map((image) => ({
        content: fs.readFileSync(image.path).toString('base64'),
        filename: image.filename,
        type: image.contentType,
        disposition: 'inline',
        content_id: image.cid,
      })),
    };

    const response = await fetch(SENDGRID_MAIL_SEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.sendgridApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SENDGRID_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await this.readErrorDetail(response);
      throw new Error(`SendGrid mail send failed with HTTP ${response.status}: ${detail}`);
    }
    this.logger.log(`Dispatched OTP email to ${params.to} via SendGrid API.`);
  }

  private async readErrorDetail(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as { errors?: Array<{ message?: string; field?: string }> };
      const messages = (body.errors ?? [])
        .map((e) => (e.field ? `${e.field}: ${e.message}` : e.message))
        .filter(Boolean);
      return messages.length > 0 ? messages.join('; ') : response.statusText;
    } catch {
      return response.statusText;
    }
  }
}
