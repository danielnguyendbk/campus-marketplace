# CMP-21 — BDD và Kiểm thử Quản lý Hồ sơ & Sở thích Người dùng

**Trạng thái: Đã kiểm chứng hoàn tất (PASS 100%) trên môi trường local; sẵn sàng nghiệm thu và đóng Story Jira CMP-21.**

Tài liệu này cung cấp đầy đủ bộ kịch bản BDD, ma trận truy vết và báo cáo thực thi cho User Story **CMP-21: Cập nhật hồ sơ cá nhân và sở thích** (FR-05, BR-03, BR-04, OpenAPI v1.2 `/me`, `/me/preferences`).

---

## 1. Nguồn & Căn cứ kỹ thuật

1. **Hồ sơ nghiệp vụ:** Bản v1.2 (`Ho_so_nghiep_vu_Campus_Marketplace_v1.2.docx`), Mục 4 (FR-05), Mục 5 (BR-03, BR-04).
2. **OpenAPI Specification 3.x v1.2:** (`packages/api-contract/openapi.yaml`):
   - `GET /api/v1/me`: Tra cứu thông tin hồ sơ người dùng hiện tại (`MeResponse`).
   - `PATCH /api/v1/me`: Cập nhật thông tin liên hệ (`displayName`, `phoneNumber`, `province`).
   - `GET /api/v1/me/preferences`: Lấy cấu hình danh mục và từ khóa sở thích (`PreferenceResponse`).
   - `PATCH /api/v1/me/preferences`: Cập nhật cấu hình sở thích (`UpdatePreferenceDto`).
3. **Backend Implementation:**
   - Controller: `apps/backend/src/modules/user/user.controller.ts`
   - Service: `apps/backend/src/modules/user/user.service.ts`
   - Repository: `apps/backend/src/modules/user/repositories/user-profile.repository.ts`
   - E2E Test Suite: `apps/backend/test/user-profile.e2e-spec.ts` (18/18 test cases PASS).
4. **Frontend Implementation:**
   - Trang cá nhân: `apps/frontend/src/app/profile/page.tsx`
   - UI Component: `apps/frontend/src/features/marketplace/components/marketplace-profile.tsx`
   - API Client: `apps/frontend/src/features/auth/api.ts` (`getPersonalProfile`, `updatePersonalProfile`, `getPreferences`, `updatePreferences`).
   - Frontend Test Suite: `apps/frontend/src/test/App.test.tsx` & `apps/frontend/src/test/api.test.ts` (119/119 test cases PASS).

---

## 2. Danh mục tài liệu trong thư mục

- `CMP-21-profile.feature`: Kịch bản BDD chuẩn Gherkin bao phủ 4 Acceptance Criteria (AC1 – AC4).
- `Test_Cases.md`: Chi tiết tiền điều kiện, các bước thực hiện, dữ liệu test và kết quả mong đợi (Oracle).
- `Traceability_Matrix.md`: Ma trận truy vết từ Acceptance Criteria, Business Rules sang Test Suites.
- `Test_Execution_Report.md`: Báo cáo kết quả thực thi tự động (18 test E2E Backend + 119 test Frontend).
- `Jira_Handover.md`: Nội dung bàn giao, mẫu comment Jira và checklist đóng Story.
