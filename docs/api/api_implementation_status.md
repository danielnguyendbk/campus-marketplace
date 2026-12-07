# API Implementation Status Matrix

Tài liệu này theo dõi trạng thái triển khai thực tế của toàn bộ 49 API operations trong OpenAPI Contract 3.x v1.2 (`packages/api-contract/openapi.yaml`) kèm endpoint giám sát hạ tầng `GET /health`.

---

## 1. Tổng quan phân loại

| Nhóm | Số lượng | Mô tả | Trạng thái hiện tại |
|---|---:|---|---|
| **Core API v1.2** | 35 | Các API cốt lõi quy định trong Hồ sơ nghiệp vụ v1.2 | Đã định nghĩa Contract (OpenAPI), nằm trong Backlog Sprint 1–3 |
| **Proposed Extensions** | 14 | Các API mở rộng bổ trợ cho UI flow, quản trị hệ thống và thông báo | Đã gắn tag `x-source: Proposed extension`, chờ duyệt chính thức |
| **Infrastructure / Health** | 1 | Endpoint kiểm tra sức khỏe hệ thống và kết nối DB Pooler (`GET /health`) | **Đã triển khai & Kiểm thử thành công** |
| **Tổng cộng** | **50** | | |

---

## 2. Chi tiết 35 Core API Operations (Hồ sơ v1.2)

| # | HTTP Method | Endpoint | Tag | Tên nghiệp vụ / Summary | Trạng thái triển khai | Backlog Ref |
|---|---|---|---|---|---|---|
| 1 | `POST` | `/auth/request-otp` | Authentication | Gửi mã OTP xác thực email trường | **Implemented & Tested (CMP-6)** | `BE-01-T01` |
| 2 | `POST` | `/auth/verify-otp` | Authentication | Xác thực OTP & nhận token tạm | **Implemented & Tested (CMP-6)** | `BE-01-T01` |
| 3 | `POST` | `/auth/register` | Authentication | Hoàn tất đăng ký & nộp thẻ SV | **Implemented & Tested (CMP-6)** | `BE-01-T02` |
| 4 | `POST` | `/auth/login` | Authentication | Đăng nhập tài khoản sinh viên | **Implemented & Tested (CMP-6)** | `BE-01-T02` |
| 5 | `GET` | `/me` | Profile | Lấy hồ sơ tài khoản hiện tại | Contract Defined | `TASK-BE-PROF-01` |
| 6 | `POST` | `/me/evidence` | Verification | Nộp lại ảnh thẻ sinh viên | Contract Defined | `TASK-BE-VERIF-01` |
| 7 | `GET` | `/me/verification` | Verification | Xem tiến trình duyệt thẻ SV | Contract Defined | `TASK-BE-VERIF-02` |
| 8 | `GET` | `/admin/verifications/{verificationId}` | Admin Verification | Chi tiết hồ sơ SV & signed URL thẻ | Contract Defined | `TASK-BE-ADMIN-01` |
| 9 | `PATCH` | `/admin/verifications/{verificationId}` | Admin Verification | Duyệt (APPROVE) hoặc từ chối (REJECT) | Contract Defined | `TASK-BE-ADMIN-02` |
| 10 | `GET` | `/me/preferences` | Preferences | Lấy cài đặt tìm kiếm/nhận tin | Contract Defined | `TASK-BE-PREF-01` |
| 11 | `PATCH` | `/me/preferences` | Preferences | Cập nhật bộ lọc trường, cơ sở | Contract Defined | `TASK-BE-PREF-02` |
| 12 | `GET` | `/posts` | Posts & Search | Tìm kiếm danh sách bài đăng bán/mua | Contract Defined | `TASK-BE-POST-01` |
| 13 | `POST` | `/posts` | Posts & Search | Đăng tin bán đồ cũ (`SELL`) hoặc tìm mua | **Implemented & Tested (`SELL`, CMP-9)** | `BE-02-T04` |
| 14 | `GET` | `/posts/{id}` | Posts & Search | Xem chi tiết bài đăng (chỉ APPROVED) | **Implemented & Tested (CMP-9)** | `BE-02-T04` |
| 15 | `PATCH` | `/posts/{id}` | Posts & Search | Sửa nội dung, giá bán bài đăng | Contract Defined | `TASK-BE-POST-04` |
| 16 | `POST` | `/posts/{id}/hide` | Post Lifecycle | Chủ bài tự ẩn bài đăng | Contract Defined | `TASK-BE-POST-05` |
| 17 | `POST` | `/posts/{id}/sold` | Post Lifecycle | Đánh dấu bài đăng đã bán (bài SELL) | Contract Defined | `TASK-BE-POST-06` |
| 18 | `POST` | `/posts/{id}/close` | Post Lifecycle | Đóng tin tìm mua (bài BUY_REQUEST) | Contract Defined | `TASK-BE-POST-07` |
| 19 | `GET` | `/feed` | Feed & Matching | Bảng tin (PendingFeedPage / ApprovedFeed) | **Implemented & Tested (CMP-12)** | `BE-02-T07` |
| 20 | `GET` | `/posts/{id}/matches` | Feed & Matching | Gợi ý đồ dùng tương thích | Implemented & Tested (CMP-14) | `TASK-BE-FEED-02` |
| 21 | `POST` | `/posts/{id}/reveal-phone` | Contact | Hiện SĐT người bán (ghi nhận event) | Contract Defined | `TASK-BE-CONT-01` |
| 22 | `POST` | `/conversations` | Conversations & Chat | Bắt đầu trò chuyện về bài đăng | Contract Defined | `TASK-BE-CHAT-01` |
| 23 | `GET` | `/conversations` | Conversations & Chat | Danh sách hội thoại của người dùng | Contract Defined | `TASK-BE-CHAT-02` |
| 24 | `GET` | `/conversations/{conversationId}/messages` | Conversations & Chat | Lịch sử tin nhắn trong hội thoại | Contract Defined | `TASK-BE-CHAT-03` |
| 25 | `POST` | `/conversations/{conversationId}/messages` | Conversations & Chat | Gửi tin nhắn văn bản | Contract Defined | `TASK-BE-CHAT-04` |
| 26 | `POST` | `/conversations/{conversationId}/attachments` | Conversations & Chat | Tải ảnh đính kèm trong tin nhắn | Contract Defined | `TASK-BE-CHAT-05` |
| 27 | `POST` | `/reports` | Reports & Reputation | Gửi tố cáo vi phạm bài đăng | **Implemented & Tested (CMP-19)** | `BE-02-T08` |
| 28 | `GET` | `/me/reports` | Reports & Reputation | Lịch sử các báo cáo đã gửi / nhận | **Implemented & Tested (CMP-19, CMP-23)** | `BE-02-T08` |
| 29 | `POST` | `/reports/{reportId}/seller-response` | Reports & Reputation | Người bán giải trình + chứng cứ trước hạn chót | **Implemented & Tested (CMP-19, CMP-23)** | `BE-02-T08` |
| 30 | `PATCH` | `/admin/reports/{reportId}` | Admin Reports | Quyết định xử lý tố cáo (RESOLVED/DISMISSED) | **Implemented & Tested (CMP-20)** | `CMP-20` |
| 31 | `GET` | `/admin/users` | Admin Users & Audit | Danh sách người dùng hệ thống | **Implemented & Tested (CMP-18)** | `CMP-18` |
| 32 | `PATCH` | `/admin/users/{userId}/status` | Admin Users & Audit | Khóa/Mở khóa tài khoản (SUSPENDED) | **Implemented & Tested (CMP-18)** | `CMP-18` |
| 33 | `GET` | `/admin/audit-logs` | Admin Users & Audit | Xem nhật ký thao tác quản trị | **Implemented & Tested (CMP-25)** | `CMP-25` |
| 34 | `GET` | `/admin/reputation-events` | Admin Users & Audit | Lịch sử biến động điểm uy tín | **Implemented & Tested (CMP-24)** | `BE-02-T09` |
| 35 | `GET` | `/admin/reports/{reportId}` | Admin Reports | Chi tiết hồ sơ tố cáo kèm bằng chứng | **Implemented & Tested (CMP-20)** | `CMP-20` |

---

## 3. Chi tiết 14 Proposed Extensions

| # | HTTP Method | Endpoint | Tag | Mục đích đề xuất | Trạng thái phê duyệt |
|---|---|---|---|---|---|
| 1 | `PATCH` | `/me` | Profile | Cho phép cập nhật tên hiển thị, avatar | Chờ duyệt nhóm |
| 2 | `GET` | `/admin/verifications` | Admin Verification | Danh sách hồ sơ SV chờ duyệt phân trang | Chờ duyệt nhóm |
| 3 | `GET` | `/categories` | Categories | Lấy danh mục ngành hàng phục vụ form đăng tin | **Implemented & Tested (CMP-9)** |
| 4 | `GET` | `/me/posts` | Posts & Search | Danh sách bài đăng do chính user quản lý | **Implemented & Tested (CMP-9)** |
| 5 | `POST` | `/posts/{id}/activate` | Post Lifecycle | Kích hoạt lại bài viết sau khi tự ẩn (`HIDDEN` -> `ACTIVE`) | Chờ duyệt nhóm |
| 6 | `POST` | `/posts/{id}/images` | Posts & Search | Thêm ảnh vào bài đăng đã tạo | Chờ duyệt nhóm |
| 7 | `DELETE` | `/posts/{id}/images/{imageId}` | Posts & Search | Xóa bớt ảnh trong bài đăng | Chờ duyệt nhóm |
| 8 | `GET` | `/conversations/{conversationId}/attachments/{attachmentId}/download` | Conversations & Chat | Lấy Signed URL tải file đính kèm bảo mật | Chờ duyệt nhóm |
| 9 | `GET` | `/reports/{reportId}` | Reports & Reputation | Xem chi tiết báo cáo và phản hồi của người bán | **Implemented & Tested (CMP-19)** |
| 10 | `GET` | `/admin/reports` | Admin Reports | Danh sách báo cáo vi phạm phân trang cho Admin | **Implemented & Tested (CMP-20)** |
| 11 | `GET` | `/admin/configs` | Admin Users & Audit | Xem danh sách cấu hình hệ thống (điểm phạt, timeout) | Chờ duyệt nhóm |
| 12 | `PATCH` | `/admin/configs/{configKey}` | Admin Users & Audit | Điều chỉnh tham số hệ thống runtime | Chờ duyệt nhóm |
| 13 | `GET` | `/me/notifications` | Notifications | Danh sách thông báo (bị tố cáo, kết quả duyệt thẻ) | **Implemented & Tested (CMP-25)** |
| 14 | `PATCH` | `/me/notifications/{id}/read` | Notifications | Đánh dấu đã đọc thông báo | **Implemented & Tested (CMP-25)** |

---

## 4. Infrastructure & Internal Monitoring

| # | HTTP Method | Endpoint | Chức năng | Trạng thái triển khai |
|---|---|---|---|---|
| 1 | `GET` | `/health` | Kiểm tra trạng thái runtime của NestJS, uptime, latency kết nối PostgreSQL Supabase Pooler qua `rejectUnauthorized: true` TLS | **ĐÃ TRIỂN KHAI & PASS E2E TEST** |

