import { ConsoleLogger, Injectable } from '@nestjs/common';
import { sanitizeLogMessage } from './log-sanitizer.util';

/**
 * Global NestJS logger that redacts passwords, tokens, OTPs, and DB connection strings
 * from every emitted log line before printing to stdout/stderr.
 */
@Injectable()
export class SanitizedLoggerService extends ConsoleLogger {
  private sanitizeArg(arg: unknown): unknown {
    if (typeof arg === 'string') {
      return sanitizeLogMessage(arg);
    }
    if (arg instanceof Error) {
      return sanitizeLogMessage(arg.stack || arg.message);
    }
    if (arg && typeof arg === 'object') {
      try {
        return sanitizeLogMessage(JSON.stringify(arg));
      } catch {
        return '[Unserializable Object]';
      }
    }
    return arg;
  }

  override log(message: unknown, ...optionalParams: unknown[]): void {
    super.log(this.sanitizeArg(message), ...optionalParams.map((p) => this.sanitizeArg(p)));
  }

  override error(message: unknown, ...optionalParams: unknown[]): void {
    super.error(this.sanitizeArg(message), ...optionalParams.map((p) => this.sanitizeArg(p)));
  }

  override warn(message: unknown, ...optionalParams: unknown[]): void {
    super.warn(this.sanitizeArg(message), ...optionalParams.map((p) => this.sanitizeArg(p)));
  }

  override debug(message: unknown, ...optionalParams: unknown[]): void {
    super.debug(this.sanitizeArg(message), ...optionalParams.map((p) => this.sanitizeArg(p)));
  }

  override verbose(message: unknown, ...optionalParams: unknown[]): void {
    super.verbose(this.sanitizeArg(message), ...optionalParams.map((p) => this.sanitizeArg(p)));
  }
}

