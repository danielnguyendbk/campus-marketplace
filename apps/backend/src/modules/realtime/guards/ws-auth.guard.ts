import { CanActivate, ExecutionContext, Injectable, Optional } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';
import { AuthenticatedUser } from '../../../common/auth/authenticated-user.interface';
import { PostgresService } from '../../../database/postgres.service';
import { UserRole, VerificationStatus } from '../../auth/auth.types';
import { AuthenticatedSocket } from '../realtime.types';

interface LiveUserStatusRow {
  id: string;
  role: UserRole;
  verification_status: VerificationStatus;
}

@Injectable()
export class WsAuthGuard implements CanActivate {
  constructor(
    @Optional() private readonly postgresService?: PostgresService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const client = context.switchToWs().getClient<AuthenticatedSocket>();
    const user = client.data?.user as AuthenticatedUser | undefined;

    if (!user || !user.id) {
      throw new WsException({
        code: 'UNAUTHORIZED',
        message: 'Yêu cầu đăng nhập để thực hiện thao tác này.',
      });
    }

    const tokenExpiresAtMs = client.data?.tokenExpiresAtMs;
    if (typeof tokenExpiresAtMs === 'number' && Date.now() >= tokenExpiresAtMs) {
      await this.revokeAndDisconnect(
        client,
        'UNAUTHORIZED',
        'Phiên đăng nhập đã hết hạn.',
      );
      throw new WsException({
        code: 'UNAUTHORIZED',
        message: 'Phiên đăng nhập đã hết hạn.',
      });
    }

    let effectiveRole: UserRole = user.role;
    let effectiveStatus: VerificationStatus = user.verificationStatus;

    if (this.postgresService) {
      const res = await this.postgresService.query<LiveUserStatusRow>(
        `SELECT "id", "role", "verification_status"
         FROM "users"
         WHERE "id" = $1 AND "deleted_at" IS NULL
         LIMIT 1;`,
        [user.id],
      );
      const liveUser = res.rows[0];
      if (!liveUser) {
        await this.revokeAndDisconnect(
          client,
          'UNAUTHORIZED',
          'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.',
        );
        throw new WsException({
          code: 'UNAUTHORIZED',
          message: 'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.',
        });
      }
      effectiveRole = liveUser.role;
      effectiveStatus = liveUser.verification_status;
      client.data.user = {
        ...user,
        role: effectiveRole,
        verificationStatus: effectiveStatus,
      };
    }

    if (effectiveStatus === 'SUSPENDED') {
      await this.revokeAndDisconnect(
        client,
        'ACCOUNT_SUSPENDED',
        'Tài khoản của bạn đã bị khóa.',
      );
      throw new WsException({
        code: 'ACCOUNT_SUSPENDED',
        message: 'Tài khoản của bạn đã bị khóa.',
      });
    }

    if (effectiveStatus !== 'APPROVED' && effectiveRole !== 'ADMIN') {
      await this.revokeAndDisconnect(
        client,
        'ACCOUNT_NOT_VERIFIED',
        'Chỉ tài khoản sinh viên đã xác thực (APPROVED) mới được phép thực hiện thao tác này.',
      );
      throw new WsException({
        code: 'ACCOUNT_NOT_VERIFIED',
        message:
          'Chỉ tài khoản sinh viên đã xác thực (APPROVED) mới được phép thực hiện thao tác này.',
      });
    }

    return true;
  }

  private async revokeAndDisconnect(
    client: AuthenticatedSocket,
    code: string,
    message: string,
  ): Promise<void> {
    if (client.rooms && typeof client.leave === 'function') {
      for (const room of Array.from(client.rooms)) {
        if (room !== client.id) {
          await client.leave(room);
        }
      }
    }
    if (client.data) {
      client.data.user = undefined;
      client.data.tokenExpiresAtMs = undefined;
    }
    if (typeof client.emit === 'function') {
      client.emit('error', { code, message });
    }
    if (typeof client.disconnect === 'function') {
      client.disconnect(true);
    }
  }
}

