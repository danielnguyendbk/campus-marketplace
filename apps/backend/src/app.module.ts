import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import * as path from 'path';
import { DatabaseModule } from './database/database.module';
import { StorageModule } from './common/storage/storage.module';
import { AdminAuditLogsModule } from './modules/admin/admin-audit-logs.module';
import { AdminReportsModule } from './modules/admin/admin-reports.module';
import { AdminUsersModule } from './modules/admin/admin-users.module';
import { AuthModule } from './modules/auth/auth.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { ChatModule } from './modules/chat/chat.module';
import { FeedModule } from './modules/feed/feed.module';
import { HealthModule } from './modules/health/health.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PostsModule } from './modules/posts/posts.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ReputationModule } from './modules/reputation/reputation.module';
import { UserModule } from './modules/user/user.module';
import { VerificationModule } from './modules/verification/verification.module';
import { JobsModule } from './jobs/jobs.module';

const customEnvFile = process.env.ENV_FILE?.trim();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        ...(customEnvFile
          ? [
              path.resolve(process.cwd(), customEnvFile),
              path.resolve(process.cwd(), '../..', customEnvFile),
              path.resolve(__dirname, '../../..', customEnvFile),
            ]
          : []),
        path.resolve(process.cwd(), '.env'),
        path.resolve(process.cwd(), 'apps/backend/.env'),
        path.resolve(__dirname, '../../.env'),
        path.resolve(__dirname, '../../../.env'),
      ],
    }),
    DatabaseModule,
    StorageModule,
    HealthModule,
    AuthModule,
    CategoriesModule,
    PostsModule,
    VerificationModule,
    ChatModule,
    UserModule,
    FeedModule,
    ReportsModule,
    ReputationModule,
    AdminUsersModule,
    AdminReportsModule,
    AdminAuditLogsModule,
    NotificationsModule,
    RealtimeModule,
    JobsModule,
  ],
})
export class AppModule {}
