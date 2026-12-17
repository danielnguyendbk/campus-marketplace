# Rà soát đóng defect — 17/12/2026

Theo yêu cầu tiếp tục rà soát và đóng lỗi của người dùng, đã đối chiếu artifacts UAT local vòng1/2, không suy ra Pass từ PR/CI. Source `5838e9297e6dd662688ad8543cc9bab47b2c5c16`; môi trường PostgreSQL local55437 / FE3301 / BE3305 / storage local riêng. Không xác nhận bản Supabase/production hay SHA khác.

[Đối chiếu read-only mới](evidence/defect-closure-review.json) ghi thời điểm, ID, audit và kết quả kiểm hash. Bốn kiểm tra review đều true; đây không phải lần chạy lại mọi ca UAT. Giữ toàn bộ logs/ảnh thực chạy trước, lịch sử Fail, Severity và giới hạn regression (1 ca cleanup DROP schema skip). Không sửa app/schema, không cần chạy lại unit/build cho thay đổi trạng thái tài liệu này.

| Defect | Trước | Kết luận và căn cứ |
|---|---|---|
| GAP-03 | Ready Retest, Sev2 | Closed: hai tab UI nhận tin không reload; Socket.IO/API khớp messageId; DB xác nhận1conversation/1tin kiểm. [Client/API](evidence/local-chat.json), [UI](evidence/ui-session-notes.json), ảnh [Buyer](evidence/gap03-buyer-sent.png)/[Seller](evidence/gap03-seller-received.png). |
| GAP-05 | Ready Retest, Sev2 | Closed: UI upload/download và gợi ý Drive; API member/non-member, quá cỡ, expiry; cleanup trên file thật và đối chứng. [Byte UI](evidence/gap05-ui-download.json), [API](evidence/local-chat.json), [retention](evidence/local-retention-floor.json), [đối chứng](evidence/local-controls.json). File UI5242881bytes (xấp xỉ5MiB); fixture API5242880bytes kiểm riêng, không gọi hai kích thước này bằng nhau. |
| GAP-06 | Ready Retest, Sev2 | Closed: Admin thấy5PNG và modal decode ảnh, tải đúng hash; Buyer/Guest bị chặn, audit thật; JSON/multipart và ma trận MIME/size/count. [UI PNG](evidence/sup07-png-ui.json), [hash PDF](evidence/sup07-ui-download.json), [API](evidence/local-api.json), [đối chứng](evidence/round2-controls.json). PDF chỉ kiểm byte, không khẳng định render PDF ngoài trình duyệt. |
| GAP-07 | Ready Retest, Sev2 | Closed: UI sửa cả hai loại tin, hard reload/login lại và DB xác nhận title/price/budgetMax. [UI](evidence/ui-session-notes.json), [DB](evidence/local-additional.json), ảnh [SELL](evidence/sup05-sell-reload.png)/[BUY](evidence/sup05-buy-reload.png). |
| DEF-001 | Ready Retest, Sev2 | Closed: UI hide/activate/sold/close; API/DB/audit đúng trạng thái; endedAt có, SOLD/CLOSED vắng feed, không tái hiện500. [API](evidence/local-api.json), [DB/feed](evidence/local-business.json), [audit review](evidence/defect-closure-review.json), ảnh sup05-sell-hidden/active/sold và sup05-buy-closed. |

Mã evidence review `UAT-LOCAL-20261217-CLOSE-01` liên kết tới các lần thực chạy `UAT-LOCAL-20261217-01/02`. Không gán thời gian/SHA mới cho lần chạy cũ. Artifact vẫn trong checkout local; cần chia sẻ/xuất bản khi nhóm review từ máy khác.

Google Sheet: các giá trị ghi và đọc lại được lưu tại [closure-sheet-verification.json](evidence/closure-sheet-verification.json), danh sách ô tại [closure-sheet-changes.tsv](closure-sheet-changes.tsv). **Đã export đọc lại xác nhận 19/19 ô đúng, 5 defect Closed, không còn Sev1/2 chưa đóng; G5-02 tự tính Pass.** Công thức, G5-08 và BA/PM sign-off không đổi. G5-02 C6 giữ nguyên công thức, không nhập Pass thủ công. Các ô BA/PM sign-off và G5-08 giữ nguyên.
