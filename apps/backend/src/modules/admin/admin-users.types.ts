import { UserRole, VerificationStatus } from '../auth/auth.types';

export interface AdminUserDto {
  id: string;
  schoolEmail: string;
  displayName: string;
  role: UserRole;
  verificationStatus: VerificationStatus;
  reputationScore: number;
  noResponseCount: number;
}

export interface AdminUserRow {
  id: string;
  school_email: string;
  display_name: string;
  role: UserRole;
  verification_status: VerificationStatus;
  reputation_score: string | number;
  no_response_count: number;
}

