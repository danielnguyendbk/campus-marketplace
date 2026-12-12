import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server } from 'socket.io';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PostgresService } from '../../database/postgres.service';
import {
  ACCESS_TOKEN_JWT,
  AccessTokenPayload,
  UserRole,
  VerificationStatus,
} from '../auth/auth.types';
import { WsAuthGuard } from './guards/ws-auth.guard';
import {
  AuthenticatedSocket,
  JoinConversationPayload,
  LeaveConversationPayload,
} from './realtime.types';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_TIMEOUT_MS = 2_147_483_647;

interface UserRow {
  id: string;
  school_email: string;
  display_name: string;
  role: UserRole;
  verification_status: VerificationStatus;
}

interface VerifiedAccessTokenPayload extends AccessTokenPayload {
  exp?: number;
}

interface ConversationMemberRow {
  id: string;
  member_low_id: string;
  member_high_id: string;
}

@Injectable()
@WebSocketGateway({
  path: '/ws',
  cors: {
    origin: '*',
    credentials: true,
  },
})
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly userSockets = new Map<string, Set<AuthenticatedSocket>>();
  private readonly socketExpiryTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  @WebSocketServer()
  server!: Server;

  constructor(
    @Inject(ACCESS_TOKEN_JWT) private readonly accessTokenJwt: JwtService,
    private readonly postgresService: PostgresService,
  ) {}

  onModuleDestroy(): void {
    for (const timer of this.socketExpiryTimers.values()) {
      clearTimeout(timer);
    }
    this.socketExpiryTimers.clear();
    this.userSockets.clear();
  }

  async handleConnection(client: AuthenticatedSocket): Promise<void> {
    // 1. Strictly forbid token passed in Query Parameter (Security policy: prevent leakage in server logs)
    if (client.handshake?.query?.token) {
      this.logger.warn(
        `Socket connection rejected: token provided via query parameter [socketId=${client.id}]`,
      );
      client.emit('error', {
        code: 'DISALLOWED_QUERY_AUTH',
        message:
          'Không được phép truyền token qua query parameter. Vui lòng sử dụng auth payload hoặc Authorization header.',
      });
      client.disconnect(true);
      return;
    }

    // 2. Extract Bearer token from auth payload or authorization header
    let rawToken = client.handshake?.auth?.token;
    if (!rawToken && client.handshake?.headers?.authorization) {
      rawToken = client.handshake.headers.authorization;
    }

    if (!rawToken || typeof rawToken !== 'string') {
      this.logger.warn(
        `Socket connection rejected: missing authentication token [socketId=${client.id}]`,
      );
      client.emit('error', {
        code: 'UNAUTHORIZED',
        message: 'Yêu cầu token xác thực để kết nối.',
      });
      client.disconnect(true);
      return;
    }

    const token = rawToken.toLowerCase().startsWith('bearer ')
      ? rawToken.slice(7).trim()
      : rawToken.trim();

    // 3. Verify JWT token
    let payload: VerifiedAccessTokenPayload;
    try {
      payload = await this.accessTokenJwt.verifyAsync<VerifiedAccessTokenPayload>(
        token,
      );
    } catch {
      this.logger.warn(
        `Socket connection rejected: invalid or expired token [socketId=${client.id}]`,
      );
      client.emit('error', {
        code: 'UNAUTHORIZED',
        message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
      });
      client.disconnect(true);
      return;
    }

    if (
      !payload ||
      payload.typ !== 'access' ||
      typeof payload.sub !== 'string'
    ) {
      client.emit('error', {
        code: 'UNAUTHORIZED',
        message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
      });
      client.disconnect(true);
      return;
    }

    const tokenExpiresAtMs =
      typeof payload.exp === 'number' ? payload.exp * 1000 : undefined;
    if (
      tokenExpiresAtMs !== undefined &&
      tokenExpiresAtMs <= Date.now()
    ) {
      client.emit('error', {
        code: 'UNAUTHORIZED',
        message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
      });
      client.disconnect(true);
      return;
    }

    // 4. Query live user from PostgreSQL (Enforce APPROVED and not SUSPENDED)
    const userRes = await this.postgresService.query<UserRow>(
      `SELECT "id", "school_email", "display_name", "role", "verification_status"
       FROM "users"
       WHERE "id" = $1 AND "deleted_at" IS NULL
       LIMIT 1;`,
      [payload.sub],
    );

    const user = userRes.rows[0];
    if (!user) {
      client.emit('error', {
        code: 'UNAUTHORIZED',
        message: 'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.',
      });
      client.disconnect(true);
      return;
    }

    if (user.verification_status === 'SUSPENDED') {
      this.logger.warn(
        `Socket connection rejected: account suspended [userId=${user.id}]`,
      );
      client.emit('error', {
        code: 'ACCOUNT_SUSPENDED',
        message: 'Tài khoản của bạn đã bị khóa.',
      });
      client.disconnect(true);
      return;
    }

    if (user.verification_status !== 'APPROVED' && user.role !== 'ADMIN') {
      this.logger.warn(
        `Socket connection rejected: account not verified [userId=${user.id}, status=${user.verification_status}]`,
      );
      client.emit('error', {
        code: 'ACCOUNT_NOT_VERIFIED',
        message:
          'Chỉ tài khoản sinh viên đã xác thực (APPROVED) mới được phép kết nối WebSocket.',
      });
      client.disconnect(true);
      return;
    }

    // 5. Connection authenticated successfully: Attach user and auto-join user personal room
    const authUser: AuthenticatedUser = {
      id: user.id,
      schoolEmail: user.school_email,
      displayName: user.display_name,
      role: user.role,
      verificationStatus: user.verification_status,
    };

    client.data.user = authUser;
    client.data.tokenExpiresAtMs = tokenExpiresAtMs;

    let sockets = this.userSockets.get(authUser.id);
    if (!sockets) {
      sockets = new Set<AuthenticatedSocket>();
      this.userSockets.set(authUser.id, sockets);
    }
    sockets.add(client);

    if (tokenExpiresAtMs !== undefined) {
      const remainingMs = tokenExpiresAtMs - Date.now();
      if (remainingMs > 0 && remainingMs <= MAX_TIMEOUT_MS) {
        const timer = setTimeout(() => {
          void this.revokeSocket(
            client,
            'UNAUTHORIZED',
            'Phiên đăng nhập đã hết hạn.',
          );
        }, remainingMs);
        timer.unref?.();
        this.socketExpiryTimers.set(client.id, timer);
      }
    }

    const userRoom = `user_${authUser.id}`;
    await client.join(userRoom);

    this.logger.log(
      `Socket connected: ${client.id} [userId=${authUser.id}, room=${userRoom}]`,
    );

    client.emit('connected', {
      userId: authUser.id,
      room: userRoom,
    });
  }

  private cleanupSocketTracking(client: AuthenticatedSocket): string | undefined {
    const timer = this.socketExpiryTimers.get(client.id);
    if (timer) {
      clearTimeout(timer);
      this.socketExpiryTimers.delete(client.id);
    }

    const userId = client.data?.user?.id;
    if (userId) {
      const sockets = this.userSockets.get(userId);
      if (sockets) {
        sockets.delete(client);
        if (sockets.size === 0) {
          this.userSockets.delete(userId);
        }
      }
    }

    return userId;
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    const userId = this.cleanupSocketTracking(client);

    this.logger.log(
      `Socket disconnected: ${client.id} [userId=${userId ?? 'anonymous'}]`,
    );
  }

  async revokeUserSessions(
    userId: string,
    code = 'ACCOUNT_SUSPENDED',
    message = 'Tài khoản của bạn đã bị khóa.',
  ): Promise<void> {
    const sockets = Array.from(this.userSockets.get(userId) ?? []);
    for (const socket of sockets) {
      await this.revokeSocket(socket, code, message);
    }
  }

  private async revokeSocket(
    client: AuthenticatedSocket,
    code: string,
    message: string,
  ): Promise<void> {
    this.cleanupSocketTracking(client);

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

    client.emit('error', { code, message });
    client.disconnect(true);
  }

  @UseGuards(WsAuthGuard)
  @SubscribeMessage('join_conversation')
  async handleJoinConversation(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: JoinConversationPayload,
  ): Promise<{ conversationId: string; room: string } | void> {
    const conversationId = data?.conversationId;

    if (!conversationId || !UUID_REGEX.test(conversationId)) {
      client.emit('error', {
        code: 'VALIDATION_FAILED',
        message: 'conversationId phải là UUID hợp lệ.',
      });
      return;
    }

    const authUser = client.data.user!;

    // Strictly enforce conversation membership for ALL roles (including ADMIN) per CMP-15
    const convRes = await this.postgresService.query<ConversationMemberRow>(
      `SELECT "id", "member_low_id", "member_high_id"
       FROM "conversations"
       WHERE "id" = $1
       LIMIT 1;`,
      [conversationId],
    );

    const conv = convRes.rows[0];
    if (!conv) {
      client.emit('error', {
        code: 'CONVERSATION_NOT_FOUND',
        message: 'Không tìm thấy cuộc trò chuyện.',
      });
      return;
    }

    if (
      authUser.id !== conv.member_low_id &&
      authUser.id !== conv.member_high_id
    ) {
      client.emit('error', {
        code: 'FORBIDDEN',
        message: 'Bạn không phải là thành viên của cuộc trò chuyện này.',
      });
      return;
    }

    const room = `conversation_${conversationId}`;
    await client.join(room);

    this.logger.log(
      `User ${authUser.id} joined conversation room: ${room} [socketId=${client.id}]`,
    );

    const payload = {
      conversationId,
      room,
    };

    client.emit('joined_conversation', payload);
    return payload;
  }

  @UseGuards(WsAuthGuard)
  @SubscribeMessage('leave_conversation')
  async handleLeaveConversation(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: LeaveConversationPayload,
  ): Promise<{ conversationId: string; room: string } | void> {
    const conversationId = data?.conversationId;

    if (!conversationId || !UUID_REGEX.test(conversationId)) {
      client.emit('error', {
        code: 'VALIDATION_FAILED',
        message: 'conversationId phải là UUID hợp lệ.',
      });
      return;
    }

    const room = `conversation_${conversationId}`;
    await client.leave(room);

    const authUser = client.data.user!;
    this.logger.log(
      `User ${authUser.id} left conversation room: ${room} [socketId=${client.id}]`,
    );

    const payload = {
      conversationId,
      room,
    };

    client.emit('left_conversation', payload);
    return payload;
  }

  emitToUser(userId: string, event: string, data: unknown): void {
    if (this.server) {
      this.server.to(`user_${userId}`).emit(event, data);
    }
  }

  emitToConversation(conversationId: string, event: string, data: unknown): void {
    if (this.server) {
      this.server.to(`conversation_${conversationId}`).emit(event, data);
    }
  }
}
