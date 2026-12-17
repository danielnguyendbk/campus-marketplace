# Biên bản nghiệm thu local — đã xuất bản18/12/2026

Đã lập [BB-UAT-LOCAL-20261217-01](UAT_LOCAL_ACCEPTANCE_MINUTES.md), BA Phú/PM Châu, ngày nghiệm thu17/12/2026; ngày lập/xuất bản18/12/2026. Link cố định: https://github.com/danielnguyendbk/campus-marketplace/blob/f6a1c1be612556d885990e2f519e2a4767f7338d/docs/qa/UAT-2026-12-17/UAT_LOCAL_ACCEPTANCE_MINUTES.md. [PR nháp#36](https://github.com/danielnguyendbk/campus-marketplace/pull/36).

**Sheet đã cập nhật và export đọc lại5/5ô đúng:** Gate_G5!F14, Evidence_Log!F35/G35/H35/G36. Chỉ thêm link và cập nhật tình trạng hồ sơ; giữ các quyết định Pass, công thức, UAT_Plan/Defect_Log và thông tin BA/PM hiện có. [Before/after và xác minh](evidence/acceptance-minutes-sheet-verification.json), [bảng ô](acceptance-minutes-sheet-changes.tsv). Không còn thiếu link biên bản local; nguồn xác nhận PM vẫn là thông tin BA cung cấp, không có chữ ký PM độc lập được tạo. Bảyartifact Supabase cũ và005gốc vẫn thiếu, Issue#34 mở; không xác minh ngược lịch sử.

Không chạy lại test/app/DB trong bước tài liệu này. Các nội dung bên dưới là lịch sử trước khi lập biên bản, câu thiếu link biên bản phản ánh trạng thái cũ.

---

# Hoàn tất xuất bản và đối chiếu Evidence_Log — 18/12/2026

Đã xuất bản **132/132 tệp** evidence/source/runbook tại commit [`cffbce26505afea7c7de59aade91b4a2aa0faa8c`](https://github.com/danielnguyendbk/campus-marketplace/tree/cffbce26505afea7c7de59aade91b4a2aa0faa8c/docs/qa/UAT-2026-12-17), qua [PR nháp #35](https://github.com/danielnguyendbk/campus-marketplace/pull/35). Đọc Git tree không đăng nhập và đối chiếu đủ132Git blobSHA khớp bản commit; [biên bản](evidence/publication-remote-verification.json). Nhóm truy cập được [index log/ảnh/tài liệu](README.md) mà không cần máy chạy UAT. Không merge/deploy.

| Hồ sơ | Xử lý thực tế |
|---|---|
| EV-09 | Tìm được DOCX nghiệp vụ v1.2 gốc trong thư mục dự án cạnhrepo; copy nguyên byte, SHA256 và bảng13/13AT khớp Sheet sau chuẩn hóa khoảng trắng/hoa thường,0khác biệt. |
| EV-10 | Tìm được PDF hướng dẫn gốc8trang trong thư mục môn học; copy nguyên byte, đọc trang4/6, rubric>=95%,0Sev1/2mở, runbook/rollback8–10phút. |
| UAT-EV-005 | Không tìm được artifact gốc. Sửa tham chiếu hiện hành tạiG18 sang log matching local01/02 có thật; giữ giới hạn lịch sử, không tạo005 rỗng. |
| EV-22 | Thêm dòng37 với metadata CI PR31/32/33, Vercel commitstatus và2KeepAlive run; chỉ tham khảo CI/cấu hình, không xác nhận Render/production runtime. |
| Local01/02/CLOSE/RECOVERY | Đổi linkF sang URL GitHub cố định ở commit publication và trạng thái đã xuất bản. Giữ nguyên ngày/SHA/kết quả thực chạy. |
| Bảy hồ sơ Supabase cũ | EV-19, UAT-EV-001/002/003, EV-20, UAT-EV-008/009: thiếu artifact gốc, chỉ lưu lịch sử; không chuyển thành Pass/Hợp lệ. |
| SIGNOFF-01 | Xuất bản bản ghi nhận trao đổi. BA Phú/PM Châu và Gate giữ nguyên; vẫn thiếu URL biên bản nhóm/xác nhận độc lập của PM. |

Phạm vi tìm kiếm gồm docs/tasks cả ignored files, thư mục môn học, workbook gốc, Git refs/history, PR28–33/comments/reviews, Issues và Actions (0artifact). Người dùng trả lời **“không có”** vị trí/link bổ sung. Đây là kết luận trong phạm vi đã tìm, không khẳng định artifact chưa từng tồn tại. [Bản ghi tìm kiếm](evidence/github-artifact-search.json); [Issue#34](https://github.com/danielnguyendbk/campus-marketplace/issues/34) tiếp tục mở cho7artifact thiếu. EV-20 không được phục dựng bằng log local hoặc tạo dòng rỗng; local retest có mã riêng và artifact riêng.

**Sheet đã lưu và đọc lại53/53ô đúng**,0ô ngoài dự kiến. Chỉ Evidence_Log thay đổi; UAT_Plan, Defect_Log, Gate_G5, mọi công thức và nội dung BA/PM sign-off giữ nguyên. GateC15 vẫnPASS theo quyết định nghiệm thu local đã ghi nhận. Evidence_Log có34ID sau khi thêm EV-22 và PUBLICATION-EVIDENCE-20261218-01. [Bảng ô cũ/mới](publication-sheet-changes.tsv), [before](evidence/publication-sheet-before.json), [after](evidence/publication-sheet-after.json), [xác minh](evidence/publication-sheet-verification.json).

Không chạy lại test sản phẩm trong lượt xuất bản tài liệu. Kết quả đã chạy trước đó vẫn904automated tests Pass +153live assertions +14checks recovery;1cleanupSkip giữ nguyên. Testedbuild5838e92, môi trường PostgreSQL/storage local; publication branch đã đồng bộ develop@e29263c nhưng không đổi SHA của lần test cũ. Gói public không chứa env, actualtoken/OTP, rawbackup/private storage hay ảnh thẻ thật. Raw backup riêng vẫn ở ngoàirepo. [Kiểm an toàn](evidence/publication-safety-check.json).

---

# Lịch sử review trước xuất bản — 18/12/2026

Đã rà31hồ sơ trước cập nhật và40file/log/ảnh local; ghi/đọc lại44/44ô đúng. Chi tiết ở [EVIDENCE_LOG_REVIEW.md](EVIDENCE_LOG_REVIEW.md) và [bảng ô đã cập nhật](evidence-log-review-changes.tsv).

Còn7hồ sơ Supabase cũ chưa có artifact gốc độc lập: EV-19, UAT-EV-001/002/003, EV-20, UAT-EV-008/009. Bốn hồ sơ local có file/log thật nhưng chưa publish; hồ sơ BA/PM ghi nhận BA Phú và PM Châu theo thông tin dự án, vẫn thiếu link biên bản nhóm. EV-09/10 cần file/link nguồn; UAT-EV-005 và EV-22 chưa có dòng ID tương ứng. Không tạo evidence rỗng hoặc xác nhận ngược lần Supabase bằng log local.

Các tab kết quả UAT/defect/Gate, công thức và xác nhận nghiệm thu giữ nguyên; Gate vẫnPASS theo quyết định nghiệm thu UAT local trước đó. Việc GatePass không được diễn giải là mọi artifact lịch sử đã được cung cấp đầy đủ.

---

# Gate G5 — PASS sau xác nhận của Phú

**Đã ghi nhận xác nhận trực tiếp của Phú cho G5-08 và G5-10, cập nhật Google Sheet và export đọc lại12/12ô đúng. Cả10điều kiện đều Pass; GateG5 tổng thể tự tính `PASS`. Mọi công thức giữ nguyên.**

Phú xác nhận nguyên văn: “có tôi xác nhận cả 2 đều pass”, sau khi được trình bày phạm vi/giới hạn UAT local và hỏi về phần BA cùng vai trò/ủy quyền xác nhận phần PM. Đây là ghi nhận quyết định của người dùng, không phải trợ lý tự ký hộ hoặc tạo một lần test mới.

- Thời điểm ghi nhận xác nhận: **17/12/2026 23:59:46 UTC+07:00**; xác minh Sheet lúc **18/12/2026 00:00:25 UTC+07:00**. Timestamp ghi nhận không được trình bày thành timestamp gửi tin nhắn đã xác minh độc lập.
- Phạm vi: source `5838e9297e6dd662688ad8543cc9bab47b2c5c16`, UAT local cô lập;904 automated tests Pass,153 live assertions,14checks phục hồi Pass; giữ giới hạn1cleanup DROP SCHEMA skip và6ca nghiệp vụ liên quan Pass.
- Không phê duyệt hoặc chứng nhận production/Supabase/deployment/SLA production. Tại thời điểm ghi nhận ban đầu artifact còn trong checkout; nay đã publish theo cập nhật18/12 ở đầu báo cáo. Raw backup/private files ngoài repo không được đưa lên Sheet.

[Biên bản ghi nhận](SIGNOFF.md) · [Confirmation JSON](evidence/signoff-confirmation.json) · [12ô ghi/đọc lại](signoff-sheet-changes.tsv) · [Biên bản xác minh](evidence/signoff-sheet-verification.json)

Minh chứng và lịch sử: [runbook](../../operations/UAT_LOCAL_RECOVERY_RUNBOOK.md), [diễn tập phục hồi](evidence/recovery-drill.json), [đóng defect](DEFECT_CLOSURE.md), [báo cáo trước xác nhận](REPORT-before-signoff.md), [regression](REPORT-before-recovery.md). Không thay lịch sử Fail, Severity, kết quả chạy cũ hoặc source SHA của từng lần.
