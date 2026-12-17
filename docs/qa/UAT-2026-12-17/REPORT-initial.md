# Đối chiếu UAT — 17/12/2026

**Gate G5 vẫn CHƯA ĐẠT. Chưa có ca UAT live mới được chạy, chưa đóng lỗi, chưa cập nhật Google Sheet.** Báo cáo này hoàn thành đối chiếu trong phạm vi an toàn; retest nghiệm thu còn Blocked. Phú có thể tự retest với các vai trò test, không cần chờ tester khác.

## Build và môi trường

- SHA kiểm tra: `5838e9297e6dd662688ad8543cc9bab47b2c5c16`; HEAD, local develop và origin/develop cùng SHA. Chưa fetch nên không xác nhận remote mới nhất. Ban đầu nhánh `feature/auth-bdd-testcase`, working tree sạch; nhánh báo cáo `docs/uat-reconciliation-20261217`.
- FE `.env.local`: API `http://localhost:3000/api/v1`. Không có tiến trình FE/BE trên các cổng 3000/3001/3005/5173; có PostgreSQL localhost:5432 nhưng chưa xác nhận database UAT.
- BE `.env`: development, DATABASE_URL trỏ project shared main bị bootstrap-uat.ts cấm, không phải UAT `cistetlwtshhykbwmnik`. DATABASE_URL được ưu tiên hơn PGHOST=localhost. Không có `.env.uat.local` ở các vị trí bootstrap đọc. Storage driver và thư mục riêng chưa được cấu hình tường minh.
- Đã đọc README, AGENTS, handoff mới nhất, baseline v1.2, seed guide và bootstrap; không chạy seed/migration/cleanup, không kết nối DB hoặc storage remote, không khởi động app bằng cấu hình này. README còn mô tả Vite/5173 trong khi code là Next.js: không dùng URL README để xác nhận deployment.
- Để tiếp tục: dev cung cấp đường dẫn cấu hình UAT riêng cho FE/BE/PostgreSQL/storage, xác nhận project UAT và thư mục/bucket riêng, URL runtime, SHA triển khai; cấp tài khoản giả Seller/Buyer/Admin và quyền audit read-only cho đối chiếu. Không gửi secret trong Sheet/chat; không dùng tài khoản sinh viên thật. Cần khôi phục dependencies theo lockfile trước build/test.

## Trước / sau đối chiếu

“Sau” dưới đây là kết luận review và đề xuất, không phải trạng thái đã ghi Sheet. Mọi lịch sử Fail được giữ nguyên.

| ID | Sheet trước | Sau đối chiếu | Phần còn thiếu |
|---|---|---|---|
| SUP-05 | Pass, S22 trống | Blocked nghiệm thu UI; đề xuất N22=Blocked | Tạo/sửa SELL và BUY_REQUEST qua Next.js, reload, API/DB/feed, ẩn/mở/đóng, SOLD SELL-only, quyền khác owner và type bất biến |
| SUP-07 | Pass, S24 trống, Q24=ab456d4 | Blocked; chưa xác nhận Pass mới | Seller nộp file thật, Admin thấy/xem/tải byte khớp, Buyer/Guest bị chặn, audit và UI |
| GAP-03 | Ready Retest, Sev 2 | Giữ Ready Retest | Hai phiên browser thật, không reload; log/ảnh độc lập; UAT-EV-001 chỉ thuật lại frontend client |
| GAP-04 | Candidate, Sev 2 | Giữ Candidate, có căn cứ đề nghị BA xác nhận đã khắc phục | API cũ mô tả keyword/category Pass; browser search giữ category được kể ở UAT-EV-002, chưa có artifact gốc |
| GAP-05 | Ready Retest, Sev 2 | Giữ Ready Retest | Log byte/hash, member/non-member, 11/5 MiB và expiry; AT-09 đang dẫn EV-20 thiếu |
| GAP-06 | Open, **đã có Sev 2** | Giữ Open/Sev 2 | PR #32 có code fix; chưa có artifact live đủ để đề xuất Closed. Tác động chặn Admin thẩm định bằng chứng là căn cứ giữ Sev 2 |
| GAP-07 | Candidate, Sev 2 | Giữ Candidate | Có API/DB cũ; chưa xác nhận sửa cả hai loại tin qua browser và reload |
| GAP-09 | Ready Retest, Sev 2 | Giữ Ready Retest | 20/20 dòng ghi Pass nhưng chưa đủ evidence hợp lệ, SUP-02 còn thiếu loại sự kiện, SUP-07 mâu thuẫn SHA |
| DEF-001 | Ready Retest, **đã có Sev 2** | Giữ Ready Retest/Sev 2 | Có API + component/jsdom cũ; thiếu Next.js UI, DB/feed/endedAt cho từng trạng thái |

## SUP-07 / GAP-06: truy vết thay đổi

UAT-EV-001 ở `a3777a4` ghi Fail: seller lưu file nhưng Admin detail không có metadata, đường dẫn thử `/evidences` trả 404. Không sửa/xóa kết quả Fail này. Endpoint mới đúng contract là `/admin/reports/{reportId}/evidences/{index}`; retest phải có index, không dùng 404 của collection để kết luận bản mới còn lỗi.

Commit `c138461` (merge PR #32 thành `5838e92`) thêm metadata `sellerEvidences`, stream nội dung local/Supabase, guard Admin, audit `VIEW_REPORT_EVIDENCE`, contract binary và UI `SellerEvidenceSection` trong admin-reports-page.tsx. PR #31 trước đó mới chuẩn bị panel UI. Vì vậy Q24=ab456d4 không thể chứng minh lần Pass chức năng mới. Không tự thay Q24 thành SHA hiện tại: chưa biết SHA thực sự của lần chạy được kể trong handoff.

Handoff 17/12 kể API UAT Pass với PNG/PDF, 5 file, index=5→400, Buyer=403, Guest=401, audit đầy đủ. Đây là lời bàn giao chưa kèm log độc lập, chưa khẳng định UI live và so khớp byte. Cần người chạy cung cấp log có timestamp/SHA/reportId và hash upload/download; chỉ sau đó mới cân nhắc Closed. Không tìm thấy bug mới qua thực chạy trong phiên này nên không sửa ứng dụng.

## Evidence và EV-20

| Bằng chứng | Test ID | Ngày / SHA / môi trường | Giá trị và giới hạn |
|---|---|---|---|
| [environment-check.json](evidence/environment-check.json) | Preflight tất cả ca | 17/12/2026 UTC; 5838e92; máy local | Kiểm cấu hình đã che secret; chứng minh blocker, không chứng minh chức năng |
| [sheet-snapshot.json](evidence/sheet-snapshot.json) | 13 AT + 7 SUP, defects và G5 | Export Google Sheet 17/12/2026; SHA audit 5838e92 | Giá trị Sheet tại thời điểm đọc, không phải log UAT; SHA/ngày từng ca là dữ liệu cũ trong snapshot |
| [isolated-unit.txt](evidence/isolated-unit.txt) | Hỗ trợ GAP-06/SUP-07 | 17/12/2026; 5838e92; Jest local, storage /tmp | Hai suite compile thất bại, **0 test chạy**; thiếu @nestjs/websockets, socket.io và Express.Multer; không quy thành UAT Fail |
| UAT-EV-001, dòng 24 Evidence_Log | AT-04/05, SUP-02/07 và retest lỗi | 17/12/2026; a3777a4; UAT/local storage theo Sheet | Chỉ đối chiếu mô tả cũ; URL là commit, không có ảnh/video/log độc lập |
| UAT-EV-002, dòng 25 | AT-01/02/13, SUP-04/06 và GAP liên quan | 17/12/2026; 639d48e; UAT + Next localhost theo Sheet | Chỉ đối chiếu mô tả cũ; URL là commit; không chứng minh AT-06..12 |
| EV-19, dòng 23 | AT-03, SUP-01/03, retest lỗi | 15/12/2026; ab456d4; UAT theo Sheet | Dòng đánh dấu Hợp lệ nhưng link chỉ commit; chưa tìm log độc lập |

Đã tìm mã EV-20/UAT-EV và file bằng chứng trong docs/tasks/scripts, tên file tracked/hidden UAT và báo cáo QA hiện có. Không tìm thấy artifact gốc EV-20 cho AT-06..12; không có ID thay thế đã xác minh. Không tạo EV-20 rỗng, không sửa S10:S16 sang UAT-EV-002 vì phạm vi không khớp. Đề xuất N10:N16=Blocked trong khi giữ Actual/ngày/build/EV-20 để truy vết. UAT-EV-008 hiện chỉ có ID ở A26, không dùng tính Pass. Không tìm ở thư mục cá nhân ngoài repository hay kho evidence nhóm chưa được chỉ định.

Đã trực tiếp thực hiện: preflight, export/read Sheet, đối chiếu code/history, thử hai suite unit (0 ca chạy). Chỉ đọc kết quả UAT cũ của cả 20 ca. **Tất cả live retest A–D còn Blocked bởi môi trường**, không có Pass chức năng mới.

## Gate G5

| Điều kiện | Sheet hiện tại | Đánh giá có căn cứ / việc còn lại |
|---|---|---|
| G5-01 | Pass | 13/13 theo ô N, chưa xác nhận tỷ lệ hợp lệ vì EV-20 thiếu; áp đề xuất Blocked sẽ buộc tính lại |
| G5-02 | Pending | Còn Sev 2 Open/Ready Retest; chưa đạt 0 lỗi |
| G5-03 | Pass | 7/7 theo ô N; SUP-05/07 chưa đủ evidence, SUP-02 tự ghi chưa kiểm mọi sự kiện; chưa xác nhận đạt |
| G5-04 | Pending | S22/S24 trống; S10:S16 trỏ EV-20 không tồn tại; nhiều evidence chỉ có commit |
| G5-05 | Pending | GAP-04 và GAP-07 còn Candidate; BA phân loại sau retest hoặc bằng chứng gốc đủ |
| G5-06 | Pass | Sheet đã có severity GAP-06/DEF-001, Closed có nội dung retest; chưa xác minh chất lượng artifact của các Closed, không coi công thức là nghiệm thu |
| G5-07 | Pending | Có mô tả tích hợp cũ; runtime hiện tại chưa cô lập, chưa có health/SHA deployment mới |
| G5-08 | Pending | Cần regression Must/quyền/expiry và BA xác nhận; không thay bằng unit/mock |
| G5-09 | Pending | Có render.yaml, workflow keep-alive và mô tả deploy; chưa tìm thấy runbook backup/restore/rollback và log diễn tập trong docs; PM/dev cung cấp |
| G5-10 | Pending | Để Phú và PM tự ký tên/ngày sau khi đủ điều kiện; không điền hộ |

## Cập nhật Sheet và bàn giao

Không có Google Drive connector được cài; mở Sheet được ở phiên không đăng nhập. Chưa xác nhận quyền chỉnh sửa nên không ghi thử vào dữ liệu chung. Đã xuất bản đọc và tạo [bảng thay đổi đề xuất theo ô](proposed-sheet-changes.tsv): tab – ID – ô – cũ – mới – căn cứ. Đây là đề xuất để Phú nhập; không tuyên bố đã lưu Sheet. Giữ ID, công thức, lịch sử Fail; không đổi Gate formulas. Dòng S retest thêm ghi chú review và ghi rõ không phải retest. Đường dẫn báo cáo trong Sheet chỉ truy cập được khi chia sẻ repository; cần link nhóm đến artifact sau khi review.

Dev: cấp cấu hình cô lập, khôi phục dependencies và xác nhận SHA runtime. Người chạy cũ: cung cấp artifact EV-20 và log retest PR #32, không chỉ link commit. Phú có thể tự chạy theo thứ tự SUP-07 → SUP-05/DEF-001 → realtime/tệp/search/edit → các bước AT-06..12 còn thiếu. Mỗi ca dùng tài khoản/tin/report giả riêng, ghi IDs, URL, thời gian có múi giờ, SHA runtime, ảnh/video UI, HTTP đã che dữ liệu và hash byte; chỉ query DB UAT để đối chiếu. Ca retention/job chỉ chạy khi xác nhận DB/storage UAT riêng và giữ nguyên dữ liệu thật. PM: chốt phân loại Candidate và cung cấp backup/rollback evidence; ký sau BA.

## Nội dung Phú gửi PM

“Em đã đối chiếu Sheet với develop@5838e92, có PR #32 sửa API/UI chứng cứ Admin nhưng chưa đủ minh chứng live để đóng GAP-06. SUP-05/07 thiếu evidence; AT-06..12 tham chiếu EV-20 chưa tìm được. Cấu hình local đang trỏ DB dùng chung, nên đã dừng mọi thao tác ghi và chưa retest UAT mới. GAP-06 giữ Open; GAP-03/05/09 và DEF-001 giữ Ready Retest; GAP-04/07 giữ Candidate. Gate G5 vẫn CHƯA ĐẠT. Nhờ dev cấp cấu hình UAT cô lập, nhóm cung cấp log EV-20/PR #32 và backup/rollback; em có thể tự retest khi môi trường sẵn sàng.”
