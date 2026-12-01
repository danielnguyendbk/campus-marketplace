# Danh sách Test Cases CMP-21: Hồ sơ Cá nhân & Sở thích

Tài liệu chi tiết các ca kiểm thử cho CMP-21 (Backend + Frontend), phân loại theo Acceptance Criteria.

---

## 1. Test Cases Backend (E2E API Tests)

Bộ test được định nghĩa trong `apps/backend/test/user-profile.e2e-spec.ts`.

| TC ID | Nhóm kiểm thử | Mục tiêu kiểm thử | Dữ liệu đầu vào | Oracle / Kết quả mong đợi | Trạng thái |
|---|---|---|---|---|---|
| **TC-BE-01** | `GET /api/v1/me` | Xem hồ sơ tài khoản APPROVED | JWT user APPROVED | HTTP 200, trả về MeProfile đầy đủ; KHÔNG trả `passwordHash`, `codeHash`, `cardImageRef` (BR-03) | **PASS** |
| **TC-BE-02** | `GET /api/v1/me` | Xem hồ sơ tài khoản PENDING | JWT user PENDING | HTTP 200, người dùng xem được hồ sơ trước khi duyệt | **PASS** |
| **TC-BE-03** | `GET /api/v1/me` | Truy cập không đăng nhập | Không có Bearer token | HTTP 401 UNAUTHORIZED | **PASS** |
| **TC-BE-04** | `PATCH /api/v1/me` | Cập nhật thông tin liên hệ hợp lệ | `displayName`, `phoneNumber`, `province` | HTTP 200, cập nhật thành công, database lưu giá trị mới | **PASS** |
| **TC-BE-05** | `PATCH /api/v1/me` | Xóa số điện thoại bằng null | `phoneNumber: null` | HTTP 200, số điện thoại được xóa thành null | **PASS** |
| **TC-BE-06** | `PATCH /api/v1/me` | Chặn tự đổi role, email, status | `role: 'ADMIN'`, `schoolEmail: '...'` | HTTP 400 VALIDATION_FAILED (forbidNonWhitelisted) | **PASS** |
| **TC-BE-07** | `PATCH /api/v1/me` | Từ chối displayName rỗng | `displayName: '   '` | HTTP 400 VALIDATION_FAILED | **PASS** |
| **TC-BE-08** | `PATCH /api/v1/me` | Chặn user PENDING sửa hồ sơ | JWT user PENDING | HTTP 403 ACCOUNT_NOT_VERIFIED | **PASS** |
| **TC-BE-09** | `PATCH /api/v1/me` | Chặn user SUSPENDED sửa hồ sơ | JWT user SUSPENDED | HTTP 403 ACCOUNT_SUSPENDED | **PASS** |
| **TC-BE-10** | `PATCH /api/v1/me` | Chặn truy cập unauthenticated | Không có Bearer token | HTTP 401 UNAUTHORIZED | **PASS** |
| **TC-BE-11** | `GET /preferences` | Lấy sở thích mặc định khi chưa tạo | JWT user APPROVED | HTTP 200, trả mảng rỗng `favoriteCategoryIds: []`, `interestKeywords: []` | **PASS** |
| **TC-BE-12** | `GET /preferences` | Chặn user PENDING xem sở thích | JWT user PENDING | HTTP 403 ACCOUNT_NOT_VERIFIED | **PASS** |
| **TC-BE-13** | `GET /preferences` | Chặn truy cập unauthenticated | Không có token | HTTP 401 UNAUTHORIZED | **PASS** |
| **TC-BE-14** | `PATCH /preferences` | Lưu sở thích hợp lệ + deduplication | Categories và keywords trùng lặp | HTTP 200, lưu dữ liệu đã lọc trùng | **PASS** |
| **TC-BE-15** | `PATCH /preferences` | Từ chối category ID không tồn tại | UUID category giả | HTTP 400 VALIDATION_FAILED | **PASS** |
| **TC-BE-16** | `PATCH /preferences` | Từ chối format body sai | Keywords không phải mảng | HTTP 400 VALIDATION_FAILED | **PASS** |
| **TC-BE-17** | `PATCH /preferences` | Chặn user PENDING sửa sở thích | JWT user PENDING | HTTP 403 ACCOUNT_NOT_VERIFIED | **PASS** |
| **TC-BE-18** | `PATCH /preferences` | Chặn truy cập unauthenticated | Không có token | HTTP 401 UNAUTHORIZED | **PASS** |

---

## 2. Test Cases Frontend (Component & Flow Tests)

Bộ test được định nghĩa trong `apps/frontend/src/test/App.test.tsx` và `apps/frontend/src/test/api.test.ts`.

| TC ID | Luồng kiểm thử | Mục tiêu kiểm thử | Dữ liệu đầu vào | Oracle / Kết quả mong đợi | Trạng thái |
|---|---|---|---|---|---|
| **TC-FE-01** | Lưu & Mở lại Profile | Kiểm tra flow lưu hồ sơ cá nhân và hiển thị lại | Nhập tên hiển thị, tỉnh thành, lưu và mở lại | Dữ liệu cập nhật hiển thị chính xác trên UI | **PASS** |
| **TC-FE-02** | Form Validation | Kiểm tra bắt lỗi form phía client | Bỏ trống các trường bắt buộc | Hiển thị cảnh báo lỗi tương ứng, chặn submit | **PASS** |
| **TC-FE-03** | API Envelope | Validate Success/Error Envelope | Envelope chuẩn `{ success: true, data }` | Parse chính xác data, bắt đúng mã lỗi | **PASS** |
| **TC-FE-04** | Quyền hiển thị | Ẩn/hiện tính năng theo verification status | Tài khoản PENDING vs APPROVED | Chỉ APPROVED mới truy cập đầy đủ tính năng sửa hồ sơ | **PASS** |
