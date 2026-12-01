# Ma trận Truy vết CMP-21 (Traceability Matrix)

Ma trận truy vết giữa Yêu cầu nghiệp vụ (Business Rules), Tiêu chí nghiệm thu (Acceptance Criteria) và Các bài test tự động (Automated Tests).

---

| Yêu cầu / AC | Mô tả Tiêu chí Nghiệm thu | Quy tắc Nghiệp vụ | Test Case Backend (`user-profile.e2e-spec.ts`) | Test Case Frontend (`App.test.tsx`, `api.test.ts`) | Kết quả |
|---|---|---|---|---|---|
| **AC 1** | **Cập nhật hồ sơ & sở thích hợp lệ:** Cho tài khoản APPROVED, khi sửa tên hiển thị, tỉnh/thành, danh mục yêu thích hoặc từ khóa sở thích với dữ liệu hợp lệ, hệ thống lưu và hiển thị các thay đổi. | FR-05, BR-03 | TC-BE-01, TC-BE-04, TC-BE-05, TC-BE-11, TC-BE-14 | TC-FE-01: saves a personal profile and shows the saved data after reopening | **PASS** |
| **AC 2** | **Cá nhân hóa bảng tin theo sở thích:** Cho người dùng cập nhật sở thích, khi mở lại bảng tin, feed ưu tiên nội dung phù hợp theo quy tắc FR-08. | FR-08, BR-04 | `feed.e2e-spec.ts` (AC3/AC4 Scoring by categories & keywords, `matchedReasons`) | `App.test.tsx` (Feed display & category matching) | **PASS** |
| **AC 3** | **Chặn tự thay đổi quyền hạn:** Cho tài khoản thông thường, khi gửi yêu cầu tự thay đổi role/verificationStatus/schoolEmail, backend từ chối. | FR-04, Security | TC-BE-06 (Chặn các trường không thuộc whitelist) | TC-FE-02 (Client form validation & schema binding) | **PASS** |
| **AC 4** | **Chặn truy cập/sửa hồ sơ người khác (IDOR Prevention):** Cho người dùng không có quyền hoặc tài khoản chưa xác minh, khi truy cập/sửa hồ sơ, backend từ chối. | BR-04, Security IDOR | TC-BE-03, TC-BE-08, TC-BE-09, TC-BE-10, TC-BE-12, TC-BE-17, TC-BE-18 (Chỉ lấy user ID từ JWT Subject, chặn PENDING/SUSPENDED) | TC-FE-04 (Role and status-based navigation) | **PASS** |
| **DoD 1** | **Bảo mật dữ liệu nhạy cảm:** Không tiết lộ passwordHash, codeHash, cardImageRef khi xem profile (`GET /api/v1/me`). | BR-03 | TC-BE-01 (`expect(body.data).not.toHaveProperty('passwordHash')`, etc.) | `App.test.tsx` (stays PENDING without exposing card images) | **PASS** |
| **DoD 2** | **Contract & Envelope Adherence:** Tuân thủ OpenAPI v1.2 MeResponse và ErrorEnvelope. | OpenAPI 3.x | TC-BE-01..18 (Tất cả response đều validate `{ success: true, data, timestamp }` hoặc `{ error, requestId }`) | `api.test.ts` (Strict envelope parsing) | **PASS** |
