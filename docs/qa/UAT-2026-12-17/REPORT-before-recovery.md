# Cập nhật đóng lỗi — 17/12/2026

**GAP-03/05/06/07 và DEF-001 đã Closed trên Google Sheet; G5-02 đã tự tính Pass, không còn Sev1/2 chưa đóng.** Đã đọc lại19/19ô cập nhật; mọi công thức, G5-08 và BA/PM sign-off giữ nguyên. GateG5 tổng thể vẫn CHƯA ĐẠT.

Đây là closure review theo yêu cầu người dùng dựa trên các lần retest thật ở5838e92; không tạo lần chạy Pass mới. Đối chiếu read-only hiện tại xác nhận dữ liệu UI, audit, tin nhắn/conversation và hash file vẫn khớp. Xem [bảng căn cứ đóng từng lỗi](DEFECT_CLOSURE.md), [19ô đã xác minh](closure-sheet-changes.tsv), [biên bản đọc lại](evidence/closure-sheet-verification.json). Severity và lịch sử Fail giữ nguyên; phạm vi closure là UAT local, không xác nhận deployment Supabase/production. Không ký thay BA/PM.

---

# Bổ sung regression / đối chứng — 17/12/2026 (round 2)

**Đã hoàn tất các mục đối chứng còn thiếu trong báo cáo trước trên UAT local, SHA `5838e9297e6dd662688ad8543cc9bab47b2c5c16`. GAP-09 đủ căn cứ kỹ thuật Closed. G5-08 hoàn tất phần kiểm chứng kỹ thuật; vẫn cần BA xác nhận theo nội dung điều kiện Gate, không ký hộ.** Gate G5 tổng thể vẫn CHƯA ĐẠT.

- Kiểm lại identity PostgreSQL `127.0.0.1:55437/campus_uat_20261217`, data_directory riêng `/tmp/campus-uat-20261217/pgdata`; BE3305 và FE3301 health200. Không dùng Supabase hay môi trường khác. Cron vẫn tắt; K=5 chỉ thay tạm trong fixture local và đã khôi phục cấu hình cũ trong finally.
- **52 checks live bổ sung Pass** (21 controls +9 verification/notifications +16 audit +4 K5 +2 UI). Cộng với101 checks trước =153 assertions, không phải153 ca UAT độc lập.
- E2E mở rộng **20 suites /238 tests Pass**. Suite CMP37 gốc có DROP SCHEMA nên chạy bản sao an toàn giữ6 assertions nghiệp vụ concurrency/replay/expiry, schema mới riêng và không DROP: **6 Pass, 1 cleanup test skip**. Tổng E2E thực thi244 Pass, không đếm lại39 test thuộc238. Với660 unit/frontend trước trên cùng code, tổng904 automated tests có kết quả Pass. Không tuyên bố suite gốc không sửa đổi đã chạy toàn bộ. Bản sao chạy tạm trong backend/test đã gỡ; mã và log giữ trong runners/evidence.
- Giữ log attempt lỗi test harness: kỳ vọng `ref` ở mọi VIEW_EVIDENCE là sai với event chỉ xem (event này dùng viewedAt; download dùng downloadedAt/ref). Đã sửa assertion theo code và chạy lại, không sửa dữ liệu để ép Pass. Attempt CMP37 đầu thất bại ở assertion cleanup vì cố ý không DROP; lần sau giữ6 ca nghiệp vụ, skip rõ duy nhất ca cleanup. Không ghi các attempt này thành lỗi ứng dụng.
- Không sửa mã app, contract, schema baseline hoặc lockfile; không merge/deploy; không BA/PM sign-off. Các file mới đều thuộc báo cáo/evidence/runner kiểm thử.

| Mục trước còn thiếu | Kết quả bổ sung / bằng chứng |
|---|---|
| AT-01 OTP hết hạn, replay ticket | SMTP catcher mới; OTP hết hạn400; ticket dùng lần đầu201, replay409, DB chỉ1 account. Không ghi OTP/token vào log. |
| AT-02 matchedReasons | Feed cho sở thích TEXTBOOK + keyword có đúng nhãn danh mục và keyword trên bài fixture. |
| AT-03 PendingFeed allowed keys | Live response mỗi item đúng5 key id/title/postType/thumbnailUrl/createdAt; không có field thừa. |
| AT-08 K cấu hình | K=5: năm report NO_RESPONSE, score5→4.9, replaykhôngtrùng; audit SYSTEM đúng5. K đã khôi phục. K3/floor0 có log vòng trước. |
| AT-10 ordering/pagination | User mới không sở thích/hoạt động; page1+page2 (limit3) khớp6ID query created_at DESC,id DESC. |
| AT-11 hidden/suspended/budget | Gợi ý không trả fixture status/owner không hợp lệ; positive pair vẫn có. SELL500k ngoài budget vẫn có thể xuất hiện theo soft scoring, không có nhãn Giá phù hợp ngân sách — đúng thiết kế hiện tại đã ghi ở EV-14/EV-20; không đổi thành lọc cứng. |
| AT-13 recipients | Đối chiếu decision notification theo reportId: đúng2 recipient Buyer và Seller. |
| SUP-01 audit fields | Kiểm actor/target/timestamp, previousStatus/newStatus, reason khi áp dụng, decision, interactionEvidence, evidenceCount/index/MIME; kiểm các loại action phát sinh trên DB. VIEW_EVIDENCE phân biệt view/download; không xuất ref ra evidence. |
| SUP-02 recipients, navigation, pagination | Đối chiếu mọi notification hiện có với report/evidence/user/admin, không sai recipient; 2 trang API disjoint; UI Trang1/2→2/2 và danh sách đổi; Xem nội dung liên quan mở đúng reportId. Read/unread và quyền khác owner đã kiểm vòng trước. |
| SUP-03 audit filter/pagination | targetType=POST+targetId, limit1/page1/page2 đúng target và khácID. |
| SUP-04 audit SYSTEM details | SYSTEM/null actor, required keys deadline/reputation; before/after/delta/cycleKey khớp reputation_events. |
| SUP-06 superseded/reject UI | Nộp2 lần, Admin pending chỉ cóE2; PATCH E1=409 SUPERSEDED_VERIFICATION; rejectE2 có reason; owner API và UI /verification hiển thị đúng reason, không hiện ảnh cũ. |
| SUP-07 MIME/size/count | 6file400, >5MiB413, ZIP415; 5tệp PNG/JPEG/WebP/PDF + PNG đúng5MiB nhận200; cả5 download khớp byte. JPEG/WebP/PDF là fixture chữ ký MIME cho upload/download; chỉ PNG có kiểm decode ảnh trên browser, không khẳng định decode mọi định dạng. |

**Ma trận13AT+7SUP:** Các mục thiếu của AT01/02/03/08/10/11/13 và SUP01/02/03/04/06/07 ở [báo cáo trước](REPORT-before-round2.md) đã được bổ sung bên trên. AT04/05/06/07/09/12 và SUP05 tiếp tục dùng evidence live vòng trước, không đổi ngày/SHA thành lần mới. Không có lỗi ứng dụng mới tái hiện trong phạm vi này. GAP09 có đủ evidence cho phạm vi20ca, không dùng tỷ lệ ô Pass để suy ra kết quả.

Bằng chứng mới, cùng ngày17/12/2026/SHA5838e92/môi trườnglocal:

- [round2-controls.json](evidence/round2-controls.json):21 checks OTP/feed/matching/MIME, timestamp/expected/actual từng bước.
- [round2-audit-notifications.json](evidence/round2-audit-notifications.json):9 checks superseded/reject/recipient/pagination, ID fixture.
- [round2-audit-fields.json](evidence/round2-audit-fields.json):16 checks audit và số liệu SYSTEM.
- [round2-k5.json](evidence/round2-k5.json):4 checks jobK5.
- [round2-ui.json](evidence/round2-ui.json):2 kiểm UI, kèm [trang1](evidence/round2-notifications-page1.png), [trang2](evidence/round2-notifications-page2.png), [điều hướng](evidence/round2-notification-navigation.png), [reject reason](evidence/round2-reject-reason-ui.png).
- [E2E238](evidence/regression-e2e-round2.txt), [CMP37 an toàn6Pass/1skip](evidence/regression-cmp37-safe-round2.txt); [source bản sao](runners/cmp37-uat-safe.e2e-spec.ts). Schema test mới được giữ lại để kiểm tra, không xóa schema public.

Mã evidence mới `UAT-LOCAL-20261217-02`, bổ sung cho `UAT-LOCAL-20261217-01`; không thay lịch sử EV-20/Supabase. Log/ảnh hiện nằm trong checkout local, chưa commit/publish cho nhóm. Các chi tiết môi trường, lệnh chạy lại và evidence vòng1 ở báo cáo trước.

**Sheet đã cập nhật và export đọc lại xác nhận 63/63 ô; công thức và BA/PM sign-off giữ nguyên** — [biên bản](evidence/round2-sheet-verification.json), [từng ô](round2-sheet-changes.tsv). Kết quả đã lưu: GAP09 Closed theo bằng chứng local; G5-08 F12 ghi kỹ thuật hoàn tất, C12 giữ Pending vì điều kiện gốc yêu cầu BA xác nhận. G5-10 và mọi BA/PM sign-off giữ nguyên. G5-02 đã tự tính Pass sau closure review5lỗi, G5-09 còn backup/restore/rollback; không tuyên bố G5 tổng thể đạt.

Để Phú gửi PM: “Đã bổ sung các đối chứng còn thiếu trên UAT local cô lập và có đủ minh chứng kỹ thuật cho20ca để khép GAP09. RegressionE2E238Pass và CMP37 nghiệp vụ6Pass, chỉskip ca cleanup DROPschema; không phát hiện bug mới. G5-08 hoàn tất kiểm chứng kỹ thuật, chờ BA xác nhận theo checklist; không ký thay. G5 tổng thể còn xác nhận BA, backup/rollback và sign-off.”

