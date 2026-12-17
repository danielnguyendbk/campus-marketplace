# BIÊN BẢN NGHIỆM THU UAT LOCAL — CAMPUS MARKETPLACE

**Mã biên bản:** BB-UAT-LOCAL-20261217-01  
**Ngày nghiệm thu:** 17/12/2026  
**Ngày lập và xuất bản biên bản:** 18/12/2026  
**Phạm vi nghiệm thu:** UAT local trên máy kiểm thử, PostgreSQL và storage local cô lập.

## 1. Thành phần và căn cứ xác nhận

| Vai trò | Người phụ trách | Nội dung ghi nhận |
|---|---|---|
| BA | Phú | Xác nhận nghiệm thu UAT local và G5-08/G5-10 đạt trong trao đổi với trợ lý. |
| PM | Châu | Xác nhận ngày 17/12/2026 theo thông tin dự án do BA Phú cung cấp. |

Biên bản được lập theo yêu cầu trực tiếp của BA Phú, ghi lại quyết định nghiệm thu đã được cung cấp; không tạo chữ ký hoặc giả định có xác nhận trực tiếp độc lập của PM Châu trong công cụ. Nguồn xác nhận và lịch sử đính chính vai trò được giữ tại [SIGNOFF.md](SIGNOFF.md) và [confirmation JSON](evidence/signoff-confirmation.json). Ngày nghiệm thu khác với ngày lập biên bản; đây không phải lần chạy UAT hoặc ký duyệt mới.

Căn cứ nghiệp vụ: [hồ sơ Campus Marketplace v1.2](sources/Ho_so_nghiep_vu_Campus_Marketplace_v1.2.docx), [rubric hướng dẫn](sources/Huong_Dan_Tieu_Luan_QLDAPM.pdf), [đối chiếu tài liệu nguồn](evidence/source-documents-verification.json). Kết quả và giới hạn chi tiết tại [báo cáo UAT](REPORT.md).

## 2. Build và môi trường nghiệm thu

| Thành phần | Giá trị đã kiểm chứng |
|---|---|
| Source SHA thực chạy | `5838e9297e6dd662688ad8543cc9bab47b2c5c16` — develop sau PR #32 |
| Database | PostgreSQL local riêng, `127.0.0.1:55437`, database `campus_uat_20261217` |
| Ứng dụng | Frontend cổng 3301; Backend cổng 3305 |
| Email kiểm thử | SMTP catcher local cổng 3325, dữ liệu giả |
| Storage | Thư mục riêng `/tmp/campus-uat-20261217/public` và `/tmp/campus-uat-20261217/private` |
| Phạm vi cách ly | Kiểm thử và diễn tập ghi dữ liệu trên PostgreSQL/storage local; không dùng Supabase chính hoặc dữ liệu sinh viên thật |

[Xác minh môi trường](evidence/gate-environment-review.json) ghi bằng chứng cấu hình hiệu lực, kết nối và kiểm tra ứng dụng. Commit xuất bản tài liệu không thay thế SHA của build thực chạy. Không công bố connection string, tài khoản đăng nhập hoặc dữ liệu backup riêng.

## 3. Kết quả nghiệm thu

| Hạng mục | Kết quả và căn cứ |
|---|---|
| Acceptance Tests | **13/13 AT đạt** trong phạm vi các bước/đối chứng local được ghi tại báo cáo và log hai vòng |
| Supplementary Tests | **7/7 SUP đạt** trong cùng phạm vi local |
| Automated tests | **904 test Pass**: 660 unit/frontend + 238 E2E + 6 CMP37 an toàn; không cộng trùng các lần chạy con |
| Kiểm tra thực tế | **153 live assertions Pass** qua hai vòng: 101 + 52; có log API/DB, ảnh UI và kiểm tra quyền |
| Recovery | **14/14 kiểm tra Pass**, đã chạy backup/restore/rollback trên các bản sao local |
| Lỗi | Không còn lỗi Sev 1/2 chưa đóng trong Defect_Log tại lần xác minh; GAP-03/05/06/07 và DEF-001 Closed theo [closure review](DEFECT_CLOSURE.md) |
| Gate G5 | **PASS** theo kết quả kỹ thuật và quyết định BA/PM đã ghi nhận trên Sheet; không tự bổ sung sign-off mới |

**Giới hạn kiểm thử:** một test cleanup có `DROP SCHEMA` được skip theo quy định repository; 6 ca nghiệp vụ CMP37 còn lại đã chạy và Pass. Giới hạn định dạng MIME, phạm vi UI và các attempt harness lỗi được giữ trong báo cáo/log. Không coi việc gọi lệnh có 0 test là Pass, không gộp kiểm tra recovery vào số test tự động.

## 4. Danh mục minh chứng local

| ID | Nội dung / artifact |
|---|---|
| UAT-LOCAL-20261217-01 | [Log API](evidence/local-api.json), [chat/quyền/tệp](evidence/local-chat.json), [nghiệp vụ/matching](evidence/local-business.json), [ghi nhận UI](evidence/ui-session-notes.json) |
| UAT-LOCAL-20261217-02 | [Đối chứng regression](evidence/round2-controls.json), [audit/notification](evidence/round2-audit-notifications.json), [E2E 238](evidence/regression-e2e-round2.txt), [CMP37 6 Pass/1 skip](evidence/regression-cmp37-safe-round2.txt) |
| UAT-LOCAL-20261217-CLOSE-01 | [Review đóng lỗi](evidence/defect-closure-review.json), [biên bản closure](DEFECT_CLOSURE.md) |
| UAT-LOCAL-20261217-RECOVERY-01 | [Diễn tập phục hồi](evidence/recovery-drill.json), [runbook](../../operations/UAT_LOCAL_RECOVERY_RUNBOOK.md), [môi trường](evidence/gate-environment-review.json) |
| UAT-LOCAL-20261217-SIGNOFF-01 | [Ghi nhận xác nhận](SIGNOFF.md), [đọc lại Sheet sau xác nhận](evidence/signoff-sheet-verification.json) |

[Chỉ mục ảnh/log đầy đủ](README.md). Evidence đã được xuất bản trong repository công khai qua [PR #35](https://github.com/danielnguyendbk/campus-marketplace/pull/35). Raw backup/private storage và thông tin bí mật không nằm trong gói chia sẻ; dữ liệu minh họa là giả.

## 5. Minh chứng lịch sử còn thiếu và cách xử lý

| ID lịch sử | Phần còn thiếu | Cách ghi nhận |
|---|---|---|
| EV-19 | Log/ảnh/video gốc của lần Supabase UAT tại build ab456d4 | Chỉ lưu lịch sử, chưa xác minh artifact gốc |
| UAT-EV-001 | Artifact gốc tại build a3777a4, gồm lần SUP-07 Fail | Giữ lịch sử Fail; không đổi bằng kết quả local |
| UAT-EV-002 | Artifact gốc tại build 639d48e | Chỉ lưu lịch sử, chưa xác minh artifact gốc |
| UAT-EV-003 | Artifact gốc tại build a3777a4 | Giữ kết quả lịch sử; chưa xác minh artifact gốc |
| EV-20 | Artifact gốc AT-06…AT-12 và SUP-04/05 tại build efb0560 | Không tạo EV-20 rỗng; local retest có mã mới riêng |
| UAT-EV-008 | Artifact gốc tại build 5838e92 trên Supabase UAT | Không đồng nhất với lần local dù cùng SHA |
| UAT-EV-009 | Artifact gốc tại build e29263c trên Supabase UAT | Chỉ lưu lịch sử, chưa xác minh artifact gốc |

Đã tìm trong repository/lịch sử Git, thư mục môn học, workbook gốc, PR28–33/comments/reviews, Issues và Actions; BA Phú cho biết không có link hoặc vị trí lưu bổ sung. [Phạm vi tìm kiếm](evidence/github-artifact-search.json), [Issue #34 còn mở](https://github.com/danielnguyendbk/campus-marketplace/issues/34). Việc chưa tìm được không chứng minh các lần đó chưa từng chạy, cũng không đủ để xác nhận chúng hợp lệ.

Tham chiếu **UAT-EV-005** cũng chưa tìm được artifact gốc: đã sửa tham chiếu hiện hành sang log matching local có thật, không tạo hồ sơ005 giả. **EV-22** chỉ chứng minh metadata CI/cấu hình đã đọc; không thay thế artifact UAT lịch sử hoặc kiểm chứng runtime production.

## 6. Kết luận và bàn giao

**Nghiệm thu UAT local Campus Marketplace ngày 17/12/2026: ĐẠT**, với BA Phú, PM Châu và các căn cứ/giới hạn nêu trên. Phạm vi được chấp nhận là build5838e92 chạy trên PostgreSQL và storage local cô lập. Các tồn đọng artifact lịch sử vẫn công khai và tiếp tục được theo dõi; không chuyển các dòng này thành đã xác minh nhờ biên bản này.

Biên bản này là tài liệu nghiệm thu được lập theo yêu cầu của BA để nhóm truy cập và tham chiếu trên Google Sheet; không phải phê duyệt production, merge/deploy, SLA hay xác nhận vận hành Supabase. Không có chữ ký điện tử/chữ ký scan được tạo trong tài liệu. Nếu nhóm cần chữ ký độc lập của từng người, thực hiện trên quy trình ký của nhóm và lưu bổ sung, giữ nguyên lịch sử nguồn xác nhận ở mục1.
