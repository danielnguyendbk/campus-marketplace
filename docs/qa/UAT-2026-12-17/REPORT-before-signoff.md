# Môi trường và diễn tập phục hồi UAT local — 17/12/2026

**Đã rà G5-07/08 và thực chạy backup/restore/rollback local:14/14 kiểm tra Pass.** Source `5838e9297e6dd662688ad8543cc9bab47b2c5c16`; không thao tác Supabase hay production. Không ghi BA/PM sign-off.

[Runbook đầy đủ](../../operations/UAT_LOCAL_RECOVERY_RUNBOOK.md) gồm preflight, backup nhất quán, restore vào DB mới, rollback artifact/config/data, xác minh API/file, BAU và lưu giữ backup. [Log thực chạy](evidence/recovery-drill.json) ghi timestamp, SHA, expected/actual/status, table/file fingerprints và kết quả từng bước. [Review môi trường hiệu lực](evidence/gate-environment-review.json) chỉ xuất metadata whitelist, không raw env/secret.

| Điều kiện | Kết quả kỹ thuật | Phạm vi |
|---|---|---|
| G5-07 | Đủ Pass | BE3305 thực trỏ PostgreSQL local55437/sourceDB riêng, storage local, cron tắt; FE3301 served bundle API3305 khớp hash build. Health200, UI/API/DB và file thật đã kiểm. FE process env không đọc được qua ps nên xác minh bằng served client bundle. |
| G5-08 | Hoàn tất kiểm chứng; chờ BA xác nhận | Đối chiếu lại evidence153 live assertions,904 automated tests Pass trên cùng source, mọi defectSev1/2 đã đóng theo closure review; giới hạn1cleanupSkip có giải thích. Không coi review này là chạy lại904test. D12 yêu cầu “BA xác nhận”, giữ C12Pending. |
| G5-09 | Đủ Pass trong phạm vi UAT local | Backup19bảng public và mọi file public/private+463artifact files BE; restore và rollback vào2DB/root mới; all hashes/counts khớp; smoke đăng nhập/đọc/ghi/upload/download thành công. Có runbook vận hành. |

Diễn tập: tạm pause chỉ BE UAT nguồn572ms để snapshot DB+storage+artifact, sau đó resume. Bản backup private nằm ngoài repo, mode0700/0600; dump có hash mật khẩu/OTP và file riêng tư nên không commit/upload. Lần restore đầu vấp schema public đã tồn tại; giữ [log attempt](evidence/recovery-drill-attempt1.json), lần thành công dùng TOC bỏ riêng entry tạo schema có sẵn, không DROP hay --clean.

Sau restore, chỉ trên bản sao: mô phỏng title/file hỏng và entrypoint không tồn tại; ghi nhận khác hash và exit!=0. Khôi phục DB/storage/artifact khác từ immutable backup; health connected, title và ảnh gốc phục hồi. Dừng BE phụ3315 sau bài test. Hash DB/storage nguồn giữ nguyên, FE3301 và BE3305 vẫn200.

| Số đo trên máy này | Kết quả |
|---|---|
| Pause snapshot | 572ms |
| Restore đến verified write/upload | 1647ms |
| Rollback đến verified runtime/title/image | 1114ms |
| Toàn bộ drill | 9748ms |

Không dùng số đo này làm SLA production. Đây là rollback BE artifact/config/data cùng SHA đã kiểm, không down migration hay rollback FE/giữa2SHA release. Write probe sau snapshot chỉ có ở bản sao và được bỏ khi rollback; nguồn UAT không mất dữ liệu. Các DB/root thử nghiệm được giữ lại, không DROP. Backup trong /tmp cần chuyển sang kho private do nhóm chỉ định trước khi coi là chính sách backup lâu dài.

Evidence mới `UAT-LOCAL-20261217-RECOVERY-01`. **Đã cập nhật và export đọc lại13/13ô đúng: G5-07=Pass, G5-09=Pass; G5-08 và G5-10 vẫn Pending.** Công thức và BA/PM sign-off không đổi. Biên bản ghi/đọc Sheet ở [recovery-sheet-verification.json](evidence/recovery-sheet-verification.json) và [bảng thay đổi](recovery-sheet-changes.tsv); chỉ các ô có verified=true mới coi đã lưu. Không đổi công thức, lịch sử defect, C12 hoặc BA/PM sign-off G5-10. G5 tổng thể chưa đạt khi còn xác nhận BA/PM.

Lịch sử: [review đóng5lỗi](DEFECT_CLOSURE.md), [báo cáo trước](REPORT-before-recovery.md), [đối chứng vòng1](REPORT-before-round2.md). Không sửa app/schema/lockfile hoặc merge/deploy. Artifact/evidence hiện trong checkout local; backup dữ liệu không nằm trong repository.
