/**
 * Sanitizes log messages by masking database credentials, secret keys,
 * passwords, OTPs, JWTs, and Bearer authorization tokens.
 */
export function sanitizeLogMessage(input: string): string {
  if (!input) return '';
  return input
    // Mask PostgreSQL / database URLs credentials: protocol://user:password@host
    .replace(
      /((?:postgres|postgresql|mysql|mongodb):\/\/[^:\s]+:)([^@\s]+)(@)/gi,
      '$1****$3',
    )
    // Mask sensitive query parameters
    .replace(
      /([?&](?:password|passwd|pwd|secret|token|api_?key|otp)=)[^&\s]+/gi,
      '$1****',
    )
    // Mask Bearer tokens first so `Authorization: Bearer <token>` preserves `Bearer ****`
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1****')
    // Mask raw JWT strings (header.payload.signature)
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '****.****.****')
    // Mask common sensitive key-values (skip already-masked Bearer ****)
    .replace(
      /(["']?(?:password|passwd|pwd|secret|api_?key|jwt_?secret|otp_?(?:hash|ticket)_?secret|smtp_?pass|r2_?secret_?access_?key|access_?token|refresh_?token|otp_?ticket|token|authorization|otp)["']?\s*[:=]\s*["']?)(?!Bearer\b)([^"',\s&\n}]+)(["']?)/gi,
      '$1****$3',
    );
}
