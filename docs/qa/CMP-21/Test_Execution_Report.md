# Báo cáo Thực thi Kiểm thử CMP-21 (Test Execution Report)

- **Ngày thực thi:** 29-11-2026 (Cuối Sprint 3).
- **Commit:** `6d3436d` (Nhánh `develop`).
- **Môi trường:** Node.js 20.20.1, pnpm 10.14.0, Windows 11.
- **Người chủ trì Story:** Nguyễn Quốc Thái (Backend Tech Lead - BE-01).
- **Phối hợp:** Huỳnh Đình Thạch (Frontend - FE-01), Phú (QA/BA).

---

## 1. Tóm tắt Kết quả Thực thi

| Hạng mục kiểm thử | Công cụ / Lệnh | Tổng số ca | Đạt (Pass) | Hỏng (Fail) | Trạng thái |
|---|---|:---:|:---:|:---:|:---:|
| **Backend E2E Profile Suite** | `pnpm --dir apps/backend test:e2e user-profile.e2e-spec.ts` | 18 | 18 | 0 | **100% PASS** |
| **Frontend Test Suite** | `pnpm --dir apps/frontend test` | 119 | 119 | 0 | **100% PASS** |
| **Code Quality (Lint)** | `pnpm lint` | — | — | 0 warnings | **PASS** |
| **Type Safety (TypeScript)** | `pnpm typecheck` | — | — | 0 errors | **PASS** |

*(Ghi chú phạm vi: Backend E2E dùng `InMemoryPostgresForUser`, Frontend Vitest dùng mock transport/API client).*

---

## 2. Chi tiết Kết quả Thực thi Backend E2E (`user-profile.e2e-spec.ts`)

```text
PASS test/user-profile.e2e-spec.ts
  User Profile & Preferences E2E (CMP-21 / BE-01-T04)
    GET /api/v1/me (BR-03 & OpenAPI v1.2 MeResponse)
      √ should return 200 and profile for APPROVED user without sensitive fields (94 ms)
      √ should return 200 and profile for PENDING user (can view profile before approval) (11 ms)
      √ should return 401 for unauthenticated request (9 ms)
    PATCH /api/v1/me (Update Contact Details)
      √ should return 200 and updated profile for APPROVED user (329 ms)
      √ should return 200 and allow clearing phoneNumber with null (10 ms)
      √ should return 400 when attempting to update protected fields (schoolEmail, role, etc.) (9 ms)
      √ should return 400 when displayName is empty whitespace (7 ms)
      √ should return 403 for PENDING user (only APPROVED can edit profile) (8 ms)
      √ should return 403 for SUSPENDED user (11 ms)
      √ should return 401 for unauthenticated request (9 ms)
    GET /api/v1/me/preferences
      √ should return 200 with default empty arrays when no preferences exist (11 ms)
      √ should return 403 for PENDING user (7 ms)
      √ should return 401 for unauthenticated request (5 ms)
    PATCH /api/v1/me/preferences
      √ should return 200 and save preferences with deduplicated categories and keywords (17 ms)
      √ should return 400 when category ID is inactive or does not exist (9 ms)
      √ should return 400 when invalid body format is sent (8 ms)
      √ should return 403 for PENDING user (7 ms)
      √ should return 401 for unauthenticated request (9 ms)

Test Suites: 1 passed, 1 total
Tests:       18 passed, 18 total
Snapshots:   0 total
Time:        103.332 s
```

---

## 3. Chi tiết Kết quả Thực thi Frontend (`App.test.tsx` & `api.test.ts`)

```text
 ✓ src/test/api.test.ts (44 tests) 233ms
 ✓ src/test/App.test.tsx (75 tests) 10184ms
   ...
   ✓ Post-authentication home and student verification > saves a personal profile and shows the saved data after reopening 310ms
   ...

 Test Files  2 passed (2)
      Tests  119 passed (119)
```

---

## 4. Đánh giá Mức độ Đáp ứng Tiêu chuẩn Hoàn thành (DoD)

1. **Clean Code & Type Safety:** Đạt. Không có lỗi biên dịch TypeScript (`pnpm typecheck`), ESLint 0 warning (`pnpm lint`).
2. **Automated Tests:** Đạt. 18/18 test E2E backend và 119/119 test frontend đều PASS.
3. **Contract & Envelope Adherence:** Đạt. Response tuân thủ chính xác OpenAPI schema v1.2, envelope chuẩn `{ success: true, data, timestamp }`.
4. **Security Directives:** Đạt.
   - Không lộ `passwordHash`, `codeHash`, `cardImageRef` theo BR-03.
   - Chặn IDOR: Backend chỉ cập nhật cho chính user từ token JWT (`req.user.id`).
   - Chặn leo quyền: `createValidationPipe` với `forbidNonWhitelisted` chặn mọi nỗ lực tự sửa `role`, `verificationStatus`, `reputationScore`.
5. **Traceability:** Đạt. Đầy đủ ma trận truy vết và tài liệu kiểm thử.

---

## 5. Kết luận & Đề xuất

User Story **CMP-21** đã hoàn thành 100% về mặt phát triển mã nguồn, kiểm thử tự động và tích hợp frontend - backend.
Đủ điều kiện chuyển trạng thái sang **Done** trên Jira và cập nhật Remaining Effort về **0h** trên Google Sheet phân công Sprint 3.
