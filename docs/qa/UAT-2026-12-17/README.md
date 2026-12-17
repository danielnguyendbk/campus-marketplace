# Biên bản nghiệm thu UAT local

[BB-UAT-LOCAL-20261217-01 — BA Phú, PM Châu, ngày17/12/2026](UAT_LOCAL_ACCEPTANCE_MINUTES.md), lập và xuất bản18/12/2026 theo yêu cầu BA. Đã gắn link vào Sheet và [đọc lại5/5ô đúng](evidence/acceptance-minutes-sheet-verification.json). Nguồn xác nhận và thiếu artifact lịch sử được ghi rõ; không tạo chữ ký PM độc lập.

# Campus Marketplace — evidence UAT local đã kiểm chứng

Source thực chạy **5838e9297e6dd662688ad8543cc9bab47b2c5c16**, ngày17/12/2026; review/bàn giao18/12/2026. Môi trường PostgreSQL55437 + FE3301 + BE3305 + SMTP3325 và storage local riêng. Kết quả GitHub/CI tại build e29263c là metadata khác, không gán SHA mới cho các lần chạy local cũ.

Đã xuất bản tại commit `cffbce26505afea7c7de59aade91b4a2aa0faa8c`, [PR nháp#35](https://github.com/danielnguyendbk/campus-marketplace/pull/35). [132/132file khớp qua Git tree anonymous](evidence/publication-remote-verification.json). Sheet đã cập nhật và đọc lại [53/53ô đúng](evidence/publication-sheet-verification.json); BA/PM và Gate giữ nguyên.

## Điểm bắt đầu

- [Báo cáo tổng hợp](REPORT.md), [review trạng thái Evidence_Log](EVIDENCE_LOG_REVIEW.md), [đóng5defect](DEFECT_CLOSURE.md).
- [Log live vòng1](evidence/local-api.json), [chat/quyền/tệp](evidence/local-chat.json), [auth/OTP](evidence/local-auth.json), [nghiệp vụ](evidence/local-business.json).
- [Đối chứng vòng2](evidence/round2-controls.json), [audit/notification](evidence/round2-audit-notifications.json), [audit fields](evidence/round2-audit-fields.json), [K5](evidence/round2-k5.json).
- [660unit/frontend](evidence/local-workspace-tests.txt), [238E2E](evidence/regression-e2e-round2.txt), [CMP37 an toàn6Pass/1cleanupSkip](evidence/regression-cmp37-safe-round2.txt). Không cộng lại39E2E và17unit đã nằm trong các bộ trên.
- [Backup/restore/rollback14checks](evidence/recovery-drill.json), [runbook](../../operations/UAT_LOCAL_RECOVERY_RUNBOOK.md), [môi trường](evidence/gate-environment-review.json).
- [Nguồn EV-09/10 nguyên bản](sources/README.md), [đối chiếu13AT](evidence/source-documents-verification.json), [EV-22: CI/status thật](EV22_DEPLOYMENT_CI_REFERENCE.md).
- [Ghi nhận nghiệm thu](SIGNOFF.md): thông tin BA Phú/PM Châu do người dùng cung cấp; chưa có biên bản nhóm hoặc xác nhận độc lập từ PM đính kèm. Không tạo chữ ký thay.

## Ảnh giao diện thực tế

| Chức năng | Ảnh / đối chiếu |
|---|---|
| Chat hai tab không reload | [Buyer](evidence/gap03-buyer-sent.png), [Seller](evidence/gap03-seller-received.png) |
| Tệp chat | [Vượt10MiB](evidence/gap05-overlimit-ui.png), [nhận tệp](evidence/gap05-received-ui.png), [hash UI](evidence/gap05-ui-download.json) |
| Sửa tin, reload | [SELL](evidence/sup05-sell-reload.png), [BUY](evidence/sup05-buy-reload.png) |
| Trạng thái tin | [Ẩn](evidence/sup05-sell-hidden.png), [mở](evidence/sup05-sell-active.png), [SOLD](evidence/sup05-sell-sold.png), [CLOSED](evidence/sup05-buy-closed.png) |
| Chứng cứ Admin | [Danh sách](evidence/sup07-admin-ui.png), [modal PNG](evidence/sup07-png-preview.png), [hash PDF](evidence/sup07-ui-download.json) |
| Notifications | [Trang1](evidence/round2-notifications-page1.png), [trang2](evidence/round2-notifications-page2.png), [điều hướng](evidence/round2-notification-navigation.png) |
| Reject reason | [UI thật](evidence/round2-reject-reason-ui.png) |

## Phạm vi và truy vết

**153assertions live +904automated tests Pass** theo log của2vòng;14checks recovery riêng. Một cleanup test DROPschema được skip để giữ quy định repository,6assertions nghiệp vụ tương ứng chạy trên schema mới và Pass. Các attempt/harness lỗi được giữ nguyên, có chú giải trong báo cáo, không biến thành bug sản phẩm hay xóa lịch sử.

Bảy hồ sơ Supabase cũ EV-19/EV-20/UAT-EV-001/002/003/008/009 vẫn **không có artifact gốc được tìm thấy** trong nguồn đã rà. BA không có vị trí lưu/link để cung cấp. [Bản ghi tìm kiếm](evidence/github-artifact-search.json) nêu phạm vi; không khẳng định artifact chưa từng tồn tại. Retest local là evidence mới, không phục dựng lần cũ. UAT-EV-005 chưa tìm được gốc; tham chiếu kiểm chứng hiện tại của matching dùng log local có thật, không tạo dòng005 rỗng.

Gói publication không chứa env, JWT/token/OTP, raw DB dump, raw ảnh thẻ/private storage. Ảnh UI và dữ liệu test là synthetic. [Kiểm an toàn publication](evidence/publication-safety-check.json). Không chạy runner vào môi trường bất kỳ: chúng có ghi fixture, giả định cấu hình UAT private ngoài repo và có guard cụ thể. Không merge/deploy qua gói này.

Bản dump/private storage chỉ giữ ngoài repo trong thư mục0700; chúng không nằm trong gói evidence được chia sẻ. Bản này không chứng nhận production/Supabase runtime hoặc SLA phục hồi.
