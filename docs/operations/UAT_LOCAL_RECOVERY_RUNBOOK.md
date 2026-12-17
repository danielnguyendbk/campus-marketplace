# Runbook vận hành và phục hồi UAT local

Phạm vi: Campus Marketplace source **5838e9297e6dd662688ad8543cc9bab47b2c5c16**, PostgreSQL/storage local riêng. Runbook được diễn tập ngày17/12/2026; không xác nhận Supabase, Render, Vercel hay production. Không có BA/PM sign-off trong tài liệu này.

## Môi trường và điều kiện trước khi thao tác

- PostgreSQL cluster `/tmp/campus-uat-20261217/pgdata`, chỉ listen127.0.0.1:55437; database nguồn `campus_uat_20261217`, role local `campus_uat`. Cluster5432 của ứng dụng khác không dùng.
- BE3305, FE3301, SMTP catcher3325. Storage nguồn: `/tmp/campus-uat-20261217/public` và `/tmp/campus-uat-20261217/private`. Cả3 cron retention/deadline/reputation=false.
- Node20.20.1, pnpm10.14.0; pg_dump/pg_restore17.11. Source SHA phải được ghi rõ; snapshot này dùng dist BE đã build/lint/typecheck/test, không dùng link commit thay log chạy.
- Secrets, email catcher, OTP, access token chỉ nằm trong file0600 hoặc bộ nhớ dưới /tmp; không cat env/mail/state/dump ra terminal dùng chia sẻ và không commit/upload chúng lên Sheet. Backup dump có password_hash/code_hash và private storage dù fixture giả, nên chỉ giữ trong thư mục0700 ngoài repository.
- Operator đối chiếu `current_database()`, `inet_server_addr()`, `inet_server_port()`, `current_setting('data_directory')` với giá trị trên trước khi ghi. Kiểm tra env hiệu lực, không chỉ tên file env. Dừng nếu gặp remote/shared project.
- Không chạy pnpm dev mặc định: `.env` gốc vẫn trỏ shared main. Dùng launcher local đã tạo. Không chạy DROP DATABASE/SCHEMA/TABLE, TRUNCATE, pg_restore --clean hoặc restore đè DB nguồn.

## Vận hành thường lệ / BAU

Đầu mỗi buổi UAT: kiểm health BE `/health` có database.status=connected và FE `/login`200; đối chiếu SHA, cổng, API base, storage, mail và cron. Sau ca upload: kiểm file public/private đúng root và tải đúng byte. Chỉ gọi job chủ động khi fixture đã tách và có backup; không bật cron khi đang chỉnh deadline/expiry.

Trước thay schema/cấu hình/artifact hoặc chạy bài test có cleanup: tạo backup nhất quán DB+storage+artifact; ghi snapshot time/hash, kiểm restore vào DB mới. Giữ các backup diễn tập hiện tại đến khi nhóm review xong. Khi làm việc lâu dài, operator cần chuyển backup khỏi /tmp tới kho private được nhóm chỉ định và xác nhận checksum; /tmp có thể bị dọn. Chưa có kho ngoài máy được chỉ định trong phiên này.

Không chạy next dev và next build cùng một `.next`. Build tuần tự với env UAT, NODE_ENV=production. Khi cần khởi động lại:

```sh
# Từ apps/backend:
python3 /tmp/campus-uat-20261217/launch.py node -r ts-node/register src/main.ts
# Từ apps/frontend, dùng production build đã kiểm:
python3 /tmp/campus-uat-20261217/launch.py node node_modules/next/dist/bin/next start -p 3301
# SMTP local, không in nội dung mail:
python3 /tmp/campus-uat-20261217/smtp.py
```

Nếu health degraded, DB identity sai, upload sai root hay checksum khác: dừng retest ghi dữ liệu, giữ log đã che bí mật và báo dev/operator. Không khắc phục bằng cách đổi sang Supabase chính. PM quyết định deployment; BA xác nhận nghiệm thu riêng.

## Backup nhất quán đã diễn tập

1. Xác minh listener3305 là BE UAT do phiên này khởi động, cron tắt và cluster/paths đúng.
2. Tạm pause **chỉ tiến trình BE UAT3305** bằng SIGSTOP; nguồn không có job/test writer khác trong bài diễn tập. Dùng finally để SIGCONT kể cả khi dump/copy lỗi. Khi dùng nhiều writer, operator phải đưa toàn bộ writer vào maintenance trước; runner này chỉ quản lý BE local3305.
3. Tính số dòng và SHA256 canonical JSON của từng bảng public; manifest file dùng SHA256 đường dẫn tương đối, bytes và SHA256 nội dung, không xuất private storage key. Tạo custom dump schema public bằng pg_dump no-owner/no-privileges; copy hai root storage và dist BE.
4. Resume BE và kiểm health. Khóa file dump0600, thư mục backup0700. Không đưa dump, ảnh thẻ hay env vào evidence git; evidence chỉ chứa metadata/hash/checks.

Lệnh nguyên tắc (runner dùng argv, không nội suy secret):

```sh
pg_dump -h 127.0.0.1 -p 55437 -U campus_uat -d campus_uat_20261217 -n public --format=custom --no-owner --no-privileges --file /PATH/PRIVATE/public.dump
pg_restore --list /PATH/PRIVATE/public.dump
```

Backup thực tế: `/tmp/campus-uat-20261217/recovery-20261217164642`. Phạm vi public gồm18 bảng nghiệp vụ và bảng_migrations, tổng19; các schema CMP37 test riêng không thuộc runtime public nên không backup trong bài này.

## Restore vào đích mới và xác minh

1. Tạo database mới có tên `campus_uat_restore_<timestamp>` trên cùng cluster55437. Không reuse DB cũ khi retry; giữ DB lỗi để điều tra, không DROP.
2. Database mới đã có schema public. Từ TOC `pg_restore --list`, comment **đúng entry SCHEMA - public** rồi dùng --use-list. Giữ các table/type/constraint/index entries; không dùng --clean hoặc lờ mọi lỗi restore. Lần đầu đã gặp schema public exists, log lỗi được giữ riêng.
3. pg_restore --exit-on-error vào DB mới; copy storage và dist vào root restore mới. So khớp mọi table count/hash và mọi file manifest với snapshot trước khi chạy app.
4. BE phụ3315 phải dùng DB/root storage mới và artifact copy; env sạch, cron tắt, mail local. Cấu hình private giữ ngoài repo; không thay runtime nguồn3305 hay FE3301.
5. Kiểm health connected, đăng nhập bằng tài khoản giả, GET bài có sẵn, POST tin mới+PNG và tải ảnh đúng byte. Query nguồn xác nhận probe mới không tồn tại ở nguồn.

```sh
pg_restore -h 127.0.0.1 -p 55437 -U campus_uat -d campus_uat_restore_TIMESTAMP --no-owner --no-privileges --exit-on-error --use-list /PATH/PRIVATE/restore.list /PATH/PRIVATE/public.dump
```

## Rollback đã diễn tập

- Failure injection chỉ trên **bản restore**: đổi title một tin giả và ghi hỏng một ảnh; kiểm hash phát hiện khác snapshot. Dừng BE phụ, thử khởi động candidate thiếu main.js và ghi nhận exit!=0. Không inject vào nguồn.
- Tạo DB `campus_uat_rollback_<timestamp>` mới, restore cùng immutable dump; copy storage/artifact từ backup sang root rollback mới. Kiểm hash DB/files và toàn bộ463 artifact files trước startup.
- Chuyển env của BE phụ3315 sang DB/storage/artifact rollback; startup từ entrypoint backup đã kiểm. Health connected, title và ảnh ban đầu phải khôi phục đúng. Đây là rollback artifact/config/data trên local, cùng source SHA đã kiểm; không phải diễn tập down migration hay rollback giữa hai release SHA khác nhau.
- Ghi RPO theo snapshot time. Bài diễn tập cố ý bỏ các write probe sau snapshot khi chuyển sang DB rollback; chúng chỉ là dữ liệu giả trên bản sao. Với môi trường có giao dịch thật, operator phải chặn writer và có quyết định xử lý các write sau snapshot trước khi dùng phương án data rollback.
- Kết thúc dừng BE phụ3315; giữ source3305/FE3301. Kiểm lại source DB/storage hash nguyên vẹn và hai health200. Giữ lại DB/artifact/log diễn tập, không xóa phá hủy.

## Chạy lại runner và đọc bằng chứng

Từ root repository, khi env/state fixture private còn tồn tại và không có writer/test khác:

```sh
node docs/qa/UAT-2026-12-17/runners/recovery-drill.cjs
```

Runner guard chỉ cho cluster/root local cụ thể, tạo DB/path mới theo timestamp, output JSON evidence riêng theo lần chạy. Runner cần dist đã build và fixture synthetic gốc trong state private. Không chạy trên môi trường bất kỳ chỉ bằng cách thay URL. Sau mỗi lần chạy, kiểm status từng bước và finally đã resume nguồn; không coi process exit0 là Pass nếu log có Fail.

[Log diễn tập14/14Pass](../qa/UAT-2026-12-17/evidence/recovery-drill.json), [attempt restore đầu](../qa/UAT-2026-12-17/evidence/recovery-drill-attempt1.json), [review môi trường hiệu lực](../qa/UAT-2026-12-17/evidence/gate-environment-review.json). Log không có credentials hay nội dung backup. Thời gian đo: pause572ms; restore→verified write1647ms; rollback→verified runtime1114ms; cảdrill9748ms. Đây là phép đo tại máy này, không cam kết RTO/RPO production.

## Áp dụng khi deployment thật

Nhóm phải chỉ định kho private ngoài máy, thời gian giữ backup, người vận hành và ngưỡng phục hồi; cập nhật URLs/CA/buckets theo môi trường đã phê duyệt. Giữ artifact known-good gắn SHA, snapshot DB/storage nhất quán và bản cấu hình tương ứng. FE dùng API base được xác minh trong build; khi rollback FE phải phục vụ lại artifact build đã kiểm của release trước, không chỉ đổi env runtime vì NEXT_PUBLIC_API_BASE_URL được compile. Phần FE/release khác SHA và down migration chưa được diễn tập trong phiên local này; không suy ra từ kết quả BE local. Không chạy bất kỳ bước production nào từ runner này. BA/PM review và sign-off được ghi riêng trong Sheet.
