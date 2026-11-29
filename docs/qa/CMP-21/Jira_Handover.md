# Bàn giao Jira CMP-21: Cập nhật hồ sơ cá nhân và sở thích

## 1. Nội dung bình luận để dán vào Jira CMP-21

```markdown
**Bàn giao & Nghiệm thu Story CMP-21: Cập nhật hồ sơ cá nhân và sở thích (Sprint 3)**

- **Chủ trì Jira:** Thái (BE Tech Lead) | Phối hợp: Thạch (FE), Phú (QA/BA).
- **Trạng thái:** HOÀN THÀNH 100% (Backend + Frontend + BDD Test Suites).
- **Commit tích hợp:** `6d3436d` trên nhánh `develop`.

### Kết quả kiểm chứng Acceptance Criteria (BDD):
1. **AC 1 (Cập nhật hồ sơ & sở thích hợp lệ):**
   - Backend `GET /api/v1/me`, `PATCH /api/v1/me`, `GET /api/v1/me/preferences`, `PATCH /api/v1/me/preferences` hoạt động chuẩn OpenAPI v1.2.
   - Frontend `/profile` cho phép sinh viên đã duyệt lưu thông tin và mở lại nguyên vẹn.
   - Bằng chứng: 18/18 E2E test cases Backend (`user-profile.e2e-spec.ts`) & 119/119 Frontend Vitest (`api.test.ts` + `App.test.tsx`) PASS.
2. **AC 2 (Cá nhân hóa bảng tin theo sở thích):**
   - Đã tích hợp cùng `FeedModule` (CMP-12), ưu tiên tin đăng theo `favoriteCategoryIds` (+4 điểm) và `interestKeywords` (+3 điểm) kèm `matchedReasons`.
3. **AC 3 (Chặn tự thay đổi role/verificationStatus):**
   - Đã kiểm chứng backend trả `400 VALIDATION_FAILED` (bảo vệ bởi whitelist validation pipe forbidNonWhitelisted).
4. **AC 4 (Chặn truy cập/sửa hồ sơ người khác - IDOR):**
   - Endpoint `/me` chỉ đọc từ JWT Subject (`req.user.id`). Chặn user `PENDING` và `SUSPENDED` (trả `403 FORBIDDEN`).
5. **Bảo mật dữ liệu nhạy cảm (BR-03):**
   - Phản hồi `/me` không chứa `passwordHash`, `codeHash`, `cardImageRef`.

### Tài liệu nghiệm thu đính kèm:
- `docs/qa/CMP-21/README.md`
- `docs/qa/CMP-21/CMP-21-profile.feature` (BDD Gherkin)
- `docs/qa/CMP-21/Test_Cases.md`
- `docs/qa/CMP-21/Traceability_Matrix.md`
- `docs/qa/CMP-21/Test_Execution_Report.md`

Đề xuất: Chuyển trạng thái Story sang **Done** và cập nhật Remaining Effort về **0h**.
```

---

## 2. Checklist DoD trước khi đóng Jira

- [x] Code Backend hoàn tất và merge vào `develop`.
- [x] Code Frontend hoàn tất trong PR #13 và merge vào `develop`.
- [x] 18/18 Test E2E Backend PASS.
- [x] 119/119 Test Vitest Frontend PASS.
- [x] `pnpm lint` 0 warning.
- [x] `pnpm typecheck` 0 error.
- [x] Hồ sơ QA BDD đầy đủ trong `docs/qa/CMP-21/`.
