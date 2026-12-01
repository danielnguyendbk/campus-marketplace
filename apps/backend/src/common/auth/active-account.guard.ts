import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PostgresService } from '../../database/postgres.service';
import { UserRole, VerificationStatus } from '../../modules/auth/auth.types';
import { AuthenticatedRequest } from './jwt-auth.guard';

interface ActiveUserLookupRow {
  id: string;
  school_email: string;
  display_name: string;
  role: UserRole;
  verification_status: VerificationStatus;
  reputation_score: string | number;
  province: string | null;
}

/**
 * Live account status guard for endpoints that permit non-APPROVED states
 * (e.g. `GET /me` and `ADMIN` routes) while immediately invalidating JWT
 * sessions when an account is `SUSPENDED` or soft-deleted.
 */
@Injectable()
export class ActiveAccountGuard implements CanActivate {
  constructor(private readonly postgresService: PostgresService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authUser = request.user;

    if (!authUser?.id) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Yêu cầu đăng nhập để tiếp tục.',
      });
    }

    const result = await this.postgresService.query<ActiveUserLookupRow>(
      `SELECT "id", "school_email", "display_name", "role", "verification_status", "reputation_score", "province"
       FROM "users"
       WHERE "id" = $1 AND "deleted_at" IS NULL
       LIMIT 1;`,
      [authUser.id],
    );

    const row = result.rows[0];
    if (!row) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.',
      });
    }

    if (row.verification_status === 'SUSPENDED') {
      throw new ForbiddenException({
        code: 'ACCOUNT_SUSPENDED',
        message: 'Tài khoản của bạn đã bị khóa.',
      });
    }

    request.user = {
      id: row.id,
      schoolEmail: row.school_email,
      role: row.role,
      verificationStatus: row.verification_status,
      displayName: row.display_name,
      reputationScore: Number(row.reputation_score),
      province: row.province,
    };

    return true;
  }
}

