import { Inject, Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { MailConfig } from '../../../config/env.config';
import { MAIL_CONFIG } from '../auth.types';
import { MailService } from './mail.service';
import { buildOtpEmail, resolveMailAssetsDir } from './otp-email.template';

@Injectable()
export class SmtpMailService extends MailService {
  private readonly logger = new Logger(SmtpMailService.name);
  private readonly transporter: nodemailer.Transporter;
  private readonly assetsDir: string;

  constructor(@Inject(MAIL_CONFIG) private readonly config: MailConfig) {
    super();
    this.transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      auth:
        config.smtpUser && config.smtpPass
          ? { user: config.smtpUser, pass: config.smtpPass }
          : undefined,
    });
    this.assetsDir = resolveMailAssetsDir();
  }

  async sendOtpEmail(params: {
    to: string;
    code: string;
    expiresInSeconds: number;
  }): Promise<void> {
    const email = buildOtpEmail({
      code: params.code,
      expiresInSeconds: params.expiresInSeconds,
      assetsDir: this.assetsDir,
    });

    await this.transporter.sendMail({
      from: this.config.from,
      to: params.to,
      subject: email.subject,
      text: email.text,
      html: email.html,
      attachments: email.inlineImages.map((image) => ({
        filename: image.filename,
        path: image.path,
        cid: image.cid,
        contentDisposition: 'inline' as const,
      })),
    });
    this.logger.log(`Dispatched OTP email to ${params.to} via SMTP.`);
  }
}
