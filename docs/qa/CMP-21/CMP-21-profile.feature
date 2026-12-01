# language: vi
Tính năng: Quản lý Hồ sơ Cá nhân và Thiết lập Sở thích (CMP-21 / FR-05)
  Là một Verified User (tài khoản đã duyệt) của Campus Marketplace
  Tôi muốn cập nhật hồ sơ cá nhân và sở thích danh mục/từ khóa
  Để thông tin liên hệ luôn chính xác và bảng tin (Feed) hiển thị các tin đăng phù hợp với nhu cầu của tôi

  Bối cảnh:
    Có người dùng sinh viên đã đăng nhập và được cấp Bearer Access Token hợp lệ.

  @CMP-21-AC1 @ProfileUpdate @PreferencesUpdate
  Kịch bản: Cập nhật thông tin hồ sơ và sở thích hợp lệ cho tài khoản APPROVED
    Cho tài khoản có trạng thái xác minh "APPROVED"
    Khi người dùng gửi yêu cầu cập nhật hồ sơ với tên hiển thị "Nguyễn Văn A" và tỉnh thành "Hà Nội"
    Thì hệ thống phản hồi HTTP 200 kèm hồ sơ đã được cập nhật
    Và thông tin nhạy cảm như "passwordHash", "codeHash", "cardImageRef" tuyệt đối không được trả về
    Khi người dùng cập nhật danh mục yêu thích và từ khóa sở thích hợp lệ
    Thì hệ thống lưu trữ cấu hình sở thích và phản hồi HTTP 200

  @CMP-21-AC2 @FeedPersonalization @FR-08
  Kịch bản: Bảng tin ưu tiên bài viết theo sở thích cá nhân đã cấu hình
    Cho tài khoản APPROVED đã thiết lập danh mục yêu thích "Đồ điện tử" và từ khóa "laptop"
    Khi người dùng mở bảng tin trang chủ "GET /api/v1/feed"
    Thì hệ thống ưu tiên hiển thị các bài đăng thuộc danh mục "Đồ điện tử" hoặc tiêu đề có chứa "laptop"
    Và kèm theo lý do gợi ý phù hợp (matchedReasons: "Khớp danh mục", "Khớp từ khóa")

  @CMP-21-AC3 @Security @ProtectedFields
  Kịch bản: Ngăn chặn tự ý thay đổi vai trò hoặc trạng thái xác minh (Privilege Escalation)
    Cho tài khoản thông thường (role: "USER", verificationStatus: "APPROVED")
    Khi người dùng gửi yêu cầu PATCH /api/v1/me với payload chứa trường được bảo vệ:
      | field              | value    |
      | role               | ADMIN    |
      | verificationStatus | APPROVED |
      | schoolEmail        | fake@... |
      | reputationScore    | 999      |
    Thì backend từ chối yêu cầu với HTTP 400 và mã lỗi "VALIDATION_FAILED"
    Và các trường vai trò và điểm uy tín trong cơ sở dữ liệu không bị thay đổi

  @CMP-21-AC4 @Security @IDOR @AccessControl
  Kịch bản: Chặn người dùng chưa xác minh hoặc truy cập/sửa hồ sơ người khác (IDOR Prevention)
    Cho người dùng có trạng thái xác minh "PENDING" hoặc "SUSPENDED"
    Khi người dùng gửi yêu cầu chỉnh sửa hồ sơ "PATCH /api/v1/me" hoặc sở thích "PATCH /api/v1/me/preferences"
    Thì backend từ chối với HTTP 403 và mã lỗi "ACCOUNT_NOT_VERIFIED" hoặc "ACCOUNT_SUSPENDED"
    Và hệ thống chỉ cập nhật hồ sơ của chính chủ dựa trên Subject Claims của JWT (ngăn chặn hoàn toàn IDOR)
