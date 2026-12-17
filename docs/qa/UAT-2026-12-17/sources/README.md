# Nguồn EV-09 / EV-10 đã tìm và đối chiếu

Hai file gốc có sẵn trong thư mục môn học cạnh repository đã được sao chép nguyên byte để nhóm truy cập. Không tạo lại tài liệu từ mô tả Sheet. Checksum/nguồn/so sánh acceptance cases tại [source-documents-verification.json](../evidence/source-documents-verification.json).

- **EV-09:** [Hồ sơ nghiệp vụ Campus Marketplace v1.2](Ho_so_nghiep_vu_Campus_Marketplace_v1.2.docx), SHA256 `0d8cbb78e14e20b38a0fb93da054306f5b5847e4ed4e157dbba77df53146cff4`. Bảng AT gốc gồm13ca; E/F trong UAT_Plan khớp13/13 sau chuẩn hóa khoảng trắng/chữ hoa thường; không đổi kịch bản gốc.
- **EV-10:** [Hướng dẫn tiểu luận QLDAPM](Huong_Dan_Tieu_Luan_QLDAPM.pdf), 8trang, SHA256 `ac7f08e4da6f31358990d17eb72318d5a616913413a49e6070496ba04a270d55`. Đã đọc text và render kiểm trang4, mục4.1–4.3; trang6 có rubric. Nguồn quy định UAT>=95%,0lỗiSev1/2mở, có runbook và rollback8–10phút. Số đo diễn tập local không suy ra SLA production.

Đây là nguồn yêu cầu/rubric, không phải minh chứng test Pass. Đã kiểm nội dung trước publication: không thấy email/ID sinh viên hoặc dữ liệu thẻ sinh viên thật trong hai tài liệu; không bao gồm env, token hay backup dữ liệu. Phiên bản gốc giữ nguyên, không chỉnh sửa để khớp kết quả test.
