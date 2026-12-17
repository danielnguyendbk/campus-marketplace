# Retest UAT local — 17/12/2026

**Đã dựng và chạy UAT thật trên máy này. Gate G5 vẫn CHƯA ĐẠT; không có BA/PM sign-off.** Kết quả mới tách khỏi các lần chạy Supabase cũ. Báo cáo đối chiếu đầu phiên giữ tại [REPORT-initial.md](REPORT-initial.md).

## Môi trường và an toàn

- Source chạy: `5838e9297e6dd662688ad8543cc9bab47b2c5c16`, chứa `c138461` / PR #32. Nhánh `docs/uat-reconciliation-20261217`; thay đổi phiên trước đã được giữ nguyên. Chưa fetch hoặc merge bản remote mới; Sheet nhắc `e29263c` là lần chạy khác, không phải SHA phiên này.
- PostgreSQL 17: cluster **initdb mới hoàn toàn** `/tmp/campus-uat-20261217/pgdata`, bind `127.0.0.1:55437`, database `campus_uat_20261217`, role UAT riêng. Không dùng cluster đang chạy cổng 5432. Đã truy vấn `current_database`, `inet_server_addr/port`, `data_directory`; log preflight và manifest xác nhận đúng cluster.
- Backend `http://localhost:3305/api/v1`, health `/health`=200; Frontend `http://localhost:3301`, API base trỏ 3305, auth live. UI đầu phiên dùng Next dev, UI PNG cuối phiên dùng production build cùng SHA.
- Storage driver `local`: ảnh tin `/tmp/campus-uat-20261217/public`; ảnh thẻ giả/chat/report `/tmp/campus-uat-20261217/private`. Đã kiểm file report tồn tại, byte tải về khớp, upload ảnh/tệp qua UI; cleanup chỉ tác động fixture chat quá hạn, giữ ảnh tin/ảnh thẻ và tệp còn hạn.
- Tạo env mới, không sao chép giá trị `.env` dùng chung. Launcher xóa giá trị fallback có trong mẫu/cấu hình cũ, đặt rõ mọi đích DB/storage/email/job; assert không có giá trị Supabase trong effective env. Cấu hình shared main ban đầu giữ nguyên nhưng **không được sử dụng** bởi BE UAT. Không kết nối Supabase/main/production.
- SMTP catcher chỉ `127.0.0.1:3325`. OTP thật đi qua SmtpMailService → catcher local → verify; nội dung mail/OTP/password/token chỉ ở bộ nhớ/tệp private 0600 ngoài repo, không vào minh chứng. Ảnh thẻ là PNG 1×1 giả; tài khoản synthetic.
- Ba cron `ENABLE_RETENTION_CRON`, `ENABLE_REPORT_DEADLINE_CRON`, `ENABLE_REPUTATION_EVALUATION_CRON` đều false. Job được gọi chủ động trên fixture riêng.
- Baseline v1.2, migration `0001_dbml_review_fixes.sql`, categories và seed UAT được nạp bằng bootstrap repository vào cluster mới. Không thay schema/migration/code ứng dụng.
- [Cấu hình đã che bí mật](evidence/local-environment.json), [identity + ID fixture + audit](evidence/local-fixture-manifest.json). Không công bố storage key ảnh thẻ, email thật hay signed URL.

## Kiểm thử tự động thực sự chạy

Node **20.20.1**, pnpm **10.14.0**. `CI=true pnpm install --frozen-lockfile` khôi phục 837 packages, lockfile không đổi. Offline install thiếu tarball nên đã tải đúng lockfile từ npm. Hai suite cũ bị thiếu dependencies nay **17/17 Pass**.

| Lệnh | Kết quả | Log |
|---|---|---|
| `pnpm test` | Backend **498/498**, frontend **162/162** Pass | [workspace](evidence/local-workspace-tests.txt) |
| Jest E2E chọn `admin-reports` và `contract-schemas` | **39/39 Pass** | [E2E](evidence/local-e2e.txt) |
| `pnpm lint` | Pass | [lint](evidence/local-lint.txt) |
| `pnpm typecheck` | Pass | [typecheck](evidence/local-typecheck.txt) |
| `pnpm build` với NODE_ENV=production | Pass | [build](evidence/local-build-production.txt) |

Tổng **699 automated tests**, không cộng lại 17 test nằm trong 498. Chỉ hai suite E2E liên quan được chạy, không tuyên bố toàn bộ `pnpm test:e2e` đã chạy. Các runner live có **101 assertions Pass** trong chín log được chấp nhận; đây là assertions, không phải 101 ca UAT độc lập.

Lần chạy runner đầu đã vấp tiền điều kiện report chưa có message (422 đúng nghiệp vụ), parser MIME OTP sai, rate limit OTP 429 và đọc sai pagination. Log attempt giữ nguyên, không gán thành bug sản phẩm. Lần build đầu chạy cùng Next dev gây xung đột `.next`; đã dừng dev, build tuần tự ở production và start lại thành công. Bản build lỗi không dùng làm bằng chứng Pass.

## Trạng thái trước / sau

“Trước” lấy từ **snapshot Sheet mới nhất**, đã khác đầu phiên: nhóm bổ sung EV-20/UAT-EV-008/009, GAP-04 Closed, GAP-06/GAP-07 Ready Retest. “Sau” là đánh giá kỹ thuật local, không phải BA/PM ký nghiệm thu. Trạng thái Closed dưới đây chỉ là **đề xuất** khi BA review minh chứng.

| ID | Trước trên Sheet mới | Sau retest local |
|---|---|---|
| SUP-05 | Pass, có tham chiếu Supabase | **Pass phạm vi UI/API/DB đã chạy**: tạo/sửa SELL/BUY, reload + đăng nhập lại, DB price=135000/budgetMax=180000; ẩn/mở, SELL SOLD, BUY CLOSED; khác owner=403, đổi type=400, BUY SOLD=409 |
| SUP-07 | Pass, SHA 5838e92; GAP-06 Ready Retest | **Pass phạm vi mới**: tạo report/giải trình mới, JSON và multipart 5 PNG; Admin metadata/xem PNG modal/tải PDF đúng hash; Buyer403/Guest401; audit thật |
| GAP-03 | Ready Retest, Sev2 | Retest **Pass**, đủ đề xuất Closed: 2 tab Buyer/Seller, nhận text không reload; API conversation dedupe và Socket.IO nhận đúng ID |
| GAP-04 | Closed, Sev2 | Xác nhận **Pass local**: keyword + TEXTBOOK có 2 đúng tin, cùng keyword + FURNITURE=0; không ghi đè Closed cũ |
| GAP-05 | Ready Retest, Sev2 | Retest **Pass**, đủ đề xuất Closed: UI >10MiB gợi ý Drive; UI gửi 5MiB/Seller tải byte khớp; API 11MiB413, nonmember403, expiry409, cleanup file thật |
| GAP-06 | Ready Retest, Sev2 | Retest **Pass**, đủ đề xuất Closed trong phạm vi trên; giữ Severity theo tác động chặn Admin thẩm định, không hạ mức |
| GAP-07 | Ready Retest, Sev2 | Retest **Pass UI/API/DB**, đủ đề xuất Closed; cả hai loại tin giữ nội dung sau hard reload và đăng nhập lại |
| GAP-09 | Ready Retest, Sev2 | **Giữ Ready Retest**: cả 20 ca có bước live mới nhưng chưa đủ để tuyên bố mọi bước/đối chứng của 20 ca đều Pass; xem ma trận dưới |
| DEF-001 | Ready Retest, Sev2 | Retest **Pass UI/API/DB/feed**, đủ đề xuất Closed sau review BA/PM; không tái hiện 500, ended_at có, SOLD/CLOSED vắng feed |

Không sửa/xóa lịch sử Fail UAT-EV-001/UAT-EV-003. Lỗi Admin thiếu evidence ở a3777a4 được thay đổi bởi c138461/PR #32; lần chạy local 5838e92 xác nhận metadata/endpoint/UI thật. Endpoint đúng có `/{index}`; không dùng 404 của collection `/evidences` để suy ra lỗi mới. PDF fixture dùng kiểm byte; việc render PDF trong trình xem ngoài không được nghiệm thu. PNG hợp lệ được trình duyệt decode thật (`complete=true`, 1×1).

## Ma trận 13 AT + 7 SUP và phạm vi evidence mới

Tất cả dưới đây chạy **17/12/2026**, SHA **5838e92**, môi trường **PostgreSQL/storage local** ở trên. “Đạt bước đã chạy” không đồng nghĩa chứng nhận toàn bộ mọi biến thể UAT; các thiếu sót ghi rõ, không mượn Pass Supabase cũ.

| Ca | Đã trực tiếp chạy | Còn thiếu / giới hạn |
|---|---|---|
| AT-01 | Domain sai400; SMTP local; OTP sai400/đúng200; không ticket400; register201 PENDING; thẻ giả201 | Chưa retest OTP hết hạn/replay ticket ở local |
| AT-02 | Approve200, preferences200, feed200; newly approved tạo SELL ACTIVE | Chưa đối chiếu riêng từng nhãn matchedReasons của feed |
| AT-03 | Guest feed401; PENDING feed200, search/detail/chat/report/post/reveal403; WS ACCOUNT_NOT_VERIFIED | Feed giới hạn chưa assert toàn bộ allowed keys theo schema trong live response |
| AT-04 | UI keyword/category; conversation dedupe; Socket.IO + hai tab UI realtime không reload | Không thay kết quả Supabase cũ bằng log local |
| AT-05 | UI 11MiB chặn + gợi ý Drive; UI gửi/tải 5MiB đúng hash; API member200/nonmember403 | Tệp synthetic, không chứa dữ liệu cá nhân |
| AT-06 | SOLD200, endedAt/khỏi feed; message và attachment expires_at bất biến; chat mới409 | Evidence local mới, không phục dựng EV-20 cũ |
| AT-07 | Tạo report sau message; seller multipart200, UNDER_REVIEW trên UI; Admin DISMISSED200 + audit | Đã kiểm nhánh DISMISSED; RESOLVED sớm kiểm ở AT-13 |
| AT-08 | 3 deadline → NO_RESPONSE, unresolved; 5→4.9; replay1event; sàn0.1→0, vẫn APPROVED | K=3 mặc định; chưa chạy K cấu hình khác |
| AT-09 | Expiry409; job scrub text/xóa file trên ACTIVE và SOLD; tệp còn hạn/ảnh tin/ảnh thẻ giữ nguyên; UI hết hạn | Chỉ fixture local; không cleanup môi trường khác |
| AT-10 | User mới không sở thích; feed không lộ HIDDEN/SOLD/CLOSED/owner suspended có đối chứng | Chưa assert ordering/pagination riêng trên user mới |
| AT-11 | SELL↔BUY cùng danh mục/giá trong ngân sách xuất hiện hai chiều với matchedReasons trong log | **Chưa retest đủ đối chứng hidden/suspended/ngoài ngân sách của matching** |
| AT-12 | Chưa tương tác422; reveal200 → report201; duplicate409 | Không lưu số điện thoại trong log |
| AT-13 | Resolve sớm thiếu reason400, có reason200 | Chưa đối chiếu từng recipient notification với reportId cụ thể trong ca này |
| SUP-01 | Audit thật các hành động post/report/verification/Admin; manifest loại actor/action | Chưa rà từng field before/after/reason của mọi loại action |
| SUP-02 | API list/read, khác owner403, DB is_read; notification verification/decision có; UI Admin read/unread | Chưa đối chiếu đầy đủ recipient của từng loại sự kiện/điều hướng/phân trang |
| SUP-03 | Audit Admin200/Buyer403/Guest401/SUSPENDED403 | Chưa retest đủ filter/pagination audit trên local |
| SUP-04 | SYSTEM actor_id=NULL cho deadline/reputation, details tồn tại | Chưa so khớp từng trường details cho mọi event |
| SUP-05 | UI/API/DB đầy đủ phần mô tả ở bảng trên | Hard reload yêu cầu đăng nhập lại; vẫn thấy dữ liệu đã lưu |
| SUP-06 | Reject/resubmit/approve; signed ảnh giả Admin200 byte khớp, Buyer403; /me và verification ẩn ảnh; profile/preference; role/status400 | Chưa retest phiên bản hồ sơ superseded và UI reject reason trên local |
| SUP-07 | JSON + multipart 5 PNG; Admin list/xem/tải; byte/PDF hash; Buyer/Guest; audit | Chưa chạy đủ ma trận MIME/5MiB/6file bằng live request phiên này; tests tự động có phạm vi riêng |

Các bước còn thiếu là **chưa chạy/chưa đủ kết luận**, không phải môi trường còn Blocked và không phải chức năng Fail. Không có blocker môi trường local còn tồn tại. GAP-09 chưa được đóng vì các giới hạn cụ thể trên và evidence local chưa được nhóm review/xuất bản.

## Danh sách bằng chứng

Mã nhóm mới **UAT-LOCAL-20261217-01**; không trùng mã UAT-EV của Supabase. Timestamp, expected/actual/status nằm trong từng JSON; SHA và cấu hình chung ở local-environment. ID synthetic ở manifest.

- [local-api.json](evidence/local-api.json): preflight, SUP-07, SUP-05, DEF-001 — 23 assertions.
- [local-chat.json](evidence/local-chat.json): dedupe, realtime client, tệp/quyền/expiry/search — 9 assertions.
- [local-auth.json](evidence/local-auth.json): OTP, verification, PENDING, profile, audit permission — 20 assertions; [attempt đầu](evidence/local-auth-attempt1.json) giữ domain/SMTP đã chạy.
- [local-jobs.json](evidence/local-jobs.json): deadline, reputation, replay, audit, cleanup — 5 assertions.
- [local-business.json](evidence/local-business.json): AT-06/07/11/12/13, 5PNG, DB/feed — 14 assertions.
- [local-additional.json](evidence/local-additional.json): JSON response, type, feed, notification, persistence — 8 assertions.
- [local-retention-floor.json](evidence/local-retention-floor.json): attachment TTL, sàn0, retention ACTIVE/SOLD — 4 assertions.
- [local-security.json](evidence/local-security.json): thiếu OTP, newly approved SELL, ảnh signed, profile, PENDING/SUSPENDED, SYSTEM — 14 assertions.
- [local-controls.json](evidence/local-controls.json): feed đối chứng, PENDING WS, privacy, retention đối chứng — 4 assertions.
- SUP-07 UI: [danh sách/PDF](evidence/sup07-admin-ui.png), [hash tải UI](evidence/sup07-ui-download.json), [modal PNG](evidence/sup07-png-preview.png), [decode ảnh](evidence/sup07-png-ui.json). Hash UI PDF đã so với hash upload trong local-api, trùng nhau.
- SUP-05 UI: [SELL sau reload](evidence/sup05-sell-reload.png), [ẩn](evidence/sup05-sell-hidden.png), [mở lại](evidence/sup05-sell-active.png), [SOLD](evidence/sup05-sell-sold.png), [BUY sau reload](evidence/sup05-buy-reload.png), [BUY CLOSED](evidence/sup05-buy-closed.png), [ghi chú phiên](evidence/ui-session-notes.json).
- Chat UI: [Buyer gửi](evidence/gap03-buyer-sent.png), [Seller nhận không reload](evidence/gap03-seller-received.png), [quá cỡ](evidence/gap05-overlimit-ui.png), [nhận tệp](evidence/gap05-received-ui.png), [byte UI bằng file gốc](evidence/gap05-ui-download.json).
- Search UI: [TEXTBOOK](evidence/gap04-search-category.png), [đối chứng FURNITURE](evidence/gap04-search-negative.png). Notifications UI: [đã đọc](evidence/sup02-notification-read.png), [lọc chưa đọc](evidence/sup02-notification-unread.png).

**EV-20:** đầu phiên không có, snapshot mới đã có Evidence_Log dòng27 mô tả retest efb0560/Supabase; F27 vẫn là commit. Chưa tìm log gốc độc lập, không coi việc thêm dòng là chứng minh kết quả. Giữ lịch sử EV-20 và bổ sung mã local mới cho các bước AT-06..12 đã chạy. Không tạo EV-20 rỗng, không gán SHA local cho kết quả Supabase cũ, không gọi matching negative Pass khi chưa chạy.

## Sheet, Gate và bàn giao

[Snapshot mới trước cập nhật](evidence/sheet-before-local-update.json) giữ các thay đổi đồng thời của nhóm; [bảng ô thay đổi](proposed-sheet-changes.tsv) dùng giá trị cũ từ snapshot này, thay cho đề xuất cũ đầu phiên. **Đã ghi và export đọc lại xác nhận 30/30 ô**; [biên bản từng ô](evidence/sheet-update-verification.json) xác nhận giá trị và công thức không đổi. Đã cập nhật Evidence_Log A31:H31; UAT_Plan O/P/Q/S của SUP-05 (dòng22), SUP-07 (dòng24) và S10:S16; Defect_Log S7/S8/S9/S10/S11/S13/S16. Không đổi cột trạng thái defect; Closed vẫn chỉ là đề xuất để BA/PM review. TSV có cột saved_verified=true, không cần nhập lại 30 ô đã xác nhận. Giữ công thức, ID, Fail cũ và mọi sign-off nguyên trạng. Đường dẫn evidence hiện là repository local, cần commit/review/chia sẻ để người khác truy cập.

| Gate | Sheet mới trước cập nhật | Đánh giá |
|---|---|---|
| G5-01 | Pass | 13/13 ô Pass cũ; chưa xác nhận toàn bộ bước local, không dùng số ô thay coverage |
| G5-02 | Pending | Còn Sev2 Ready Retest; các Closed mới chỉ là đề xuất sau review |
| G5-03 | Pass | Ô SUP cũ Pass; các giới hạn local vẫn ghi rõ |
| G5-04 | Pass | Công thức đã đủ ô sau nhóm bổ sung; chất lượng/link artifact gốc Supabase chưa xác minh đủ, local artifact chưa publish |
| G5-05 | Pass | Nhóm đã phân loại Candidate; không ghi đè lịch sử |
| G5-06 | Pass | Severity đã có; kiểm review retest/evidence trước đóng |
| G5-07 | Pending | Có preflight/health/write + storage thật và UI/BE/PostgreSQL local; **đủ đề xuất review môi trường local**, không chứng nhận Supabase hay production |
| G5-08 | Pending | Còn các bước regression/đối chứng trong ma trận; toàn bộ E2E chưa chạy; BA phải review phạm vi Must |
| G5-09 | Pending | Chưa có minh chứng backup/restore/rollback/BAU; cấu hình deploy/keepalive không thay thế diễn tập |
| G5-10 | Pending | Phú/PM tự xác nhận sau review; không ghi hộ tên/ngày |

Phú: review ảnh/log và các đề xuất đóng GAP-03/05/06/07/DEF-001; chạy các bước còn thiếu nếu cần phạm vi đầy đủ trước G5-08/GAP-09. Dev/PM: review/xuất bản artifact, cung cấp log EV-20 gốc và runbook + bằng chứng backup/restore/rollback. Không merge/deploy; không sửa mã ứng dụng.

## Chạy lại local

Dịch vụ PostgreSQL/BE/SMTP/Next production đang để chạy cho Phú. Cấu hình private chỉ ở `/tmp/campus-uat-20261217/` (có thể mất khi máy dọn /tmp). Không commit env.json/runtime.env/mail/state. Launcher kiểm target trước khi chạy; không dùng `pnpm dev` mặc định vì sẽ đọc cấu hình shared main.

- PostgreSQL: `pg_ctl -D /tmp/campus-uat-20261217/pgdata status`; nếu đã dừng, start với `-o '-p 55437 -h 127.0.0.1 -k /tmp/campus-uat-20261217'` và log riêng trong thư mục này.
- Backend, từ apps/backend: `python3 /tmp/campus-uat-20261217/launch.py node -r ts-node/register src/main.ts`.
- Frontend, từ apps/frontend: `python3 /tmp/campus-uat-20261217/launch.py node node_modules/next/dist/bin/next start -p 3301`.
- SMTP catcher: `python3 /tmp/campus-uat-20261217/smtp.py`. Không mở mail.json khi chia sẻ màn hình/log.
- Runner ở [runners](runners/) ghi fixture mới và dùng state private từ lần trước; không chạy tất cả tùy tiện trên DB đã dùng. `local-auth` tiếp tục mail chưa dùng và có rate limit thật; `local-jobs` seed riêng nhưng giả định attachment hết hạn của ca chat tồn tại. Đây là runner ghi lại lần retest, không phải suite reset tự động/idempotent.

## Đoạn Phú gửi PM

“Em đã dựng UAT PostgreSQL và storage local riêng, xác minh health/DB identity/file thật; không dùng Supabase chính. Bản 5838e92 chứa PR #32 đã retest chứng cứ Admin qua API và UI; SUP-05 cũng đã tạo/sửa/reload/đổi trạng thái qua UI và đối chiếu DB/feed. Realtime hai tab và tải tệp chat đã có ảnh/hash. 699 automated tests Pass, 101 live assertions Pass trong phạm vi ghi rõ. Đủ minh chứng local để review đóng GAP-03/05/06/07 và DEF-001; GAP-09 giữ Ready Retest do còn các bước đối chứng/coverage chưa đầy đủ. EV-20 nay có dòng Sheet nhưng chưa tìm được log gốc độc lập. G5 vẫn CHƯA ĐẠT; cần review artifact, hoàn tất regression/backup-rollback và BA/PM sign-off.”
