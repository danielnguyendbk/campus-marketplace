# EV-22 — Đối chiếu cấu hình deployment và CI gốc

Nguồn: GitHub API đọc trực tiếp repository ngày18/12/2026. [Metadata CI/status](evidence/ev22-ci-status-metadata.json) lưu SHA, tên check, kết quả, timestamp và URL gốc. Đây là evidence tham khảo hạ tầng/CI, không phải UAT hay kiểm định production runtime.

| Build / PR | CI đã đọc | Deployment/KeepAlive status |
|---|---|---|
| 639d48e / PR31 | [CI50004259303 success](https://github.com/danielnguyendbk/campus-marketplace/actions/runs/50004259303) | Vercel status success; [KeepAlive50014046720 success](https://github.com/danielnguyendbk/campus-marketplace/actions/runs/50014046720) |
| 5838e92 / PR32 | [CI50082620595 success](https://github.com/danielnguyendbk/campus-marketplace/actions/runs/50082620595) | Vercel status success; [KeepAlive50090464821 success](https://github.com/danielnguyendbk/campus-marketplace/actions/runs/50090464821) |
| e29263c / PR33 | [CI50091247059 success](https://github.com/danielnguyendbk/campus-marketplace/actions/runs/50091247059) | Vercel status success; không suy diễn KeepAlive run không có trong metadata |

Cấu hình source đã có: [render.yaml](../../../render.yaml), [keep-alive.yml](../../../.github/workflows/keep-alive.yml), [frontend package](../../../apps/frontend/package.json). Vercel success là commit status được trả về; không khẳng định đã đăng nhập dashboard hoặc kiểm trực tiếp production. Render service/config tồn tại trong source không tự chứng minh deployment thành công. Hai KeepAlive run success là kết quả tại thời điểm ghi trong API, không chứng minh uptime/SLA lâu dài.

Artifact gốc7lần UAT Supabase vẫn chưa tìm được: PR28–33 không có link file/log/ảnh gốc đủ kiểm chứng; Actions artifact listing trả total_count=0. Không dùng CI hoặc EV-22 để thay những kết quả UAT lịch sử. Báo cáo tìm kiếm ở [github-artifact-search.json](evidence/github-artifact-search.json).
