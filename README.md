# Hikari Truyện Audio — HTML + Edge TTS Backend

Ứng dụng đọc truyện tiếng Việt bằng giọng Microsoft Edge Neural `vi-VN-HoaiMyNeural`.

## Có gì trong dự án?

- `public/index.html`: giao diện HTML độc lập, chạy trên Android/Chrome. Có ô nhập URL backend và mã API.
- `server.js`: Express API nhận URL chương, tạo audio MP3 theo từng đoạn.
- `lib/extractor.js`: tải HTML, lọc menu/quảng cáo thường gặp, trích văn bản và tìm link chương tiếp.
- `lib/chunker.js`: chia văn bản theo đoạn/câu để TTS đọc mượt.
- `render.yaml`: cấu hình tham khảo cho Render.

## Cách dùng sau khi deploy

### Cách 1 — Dùng giao diện ngay trên máy chủ

Sau khi deploy thành công, mở URL Render, ví dụ `https://hikari-truyen-audio.onrender.com`. Giao diện được host cùng backend nên ô địa chỉ máy chủ tự nhận. Nhập URL chương truyện và nhấn **Tải chương**.

### Cách 2 — Mở riêng file HTML trên Android

1. Tải `hikari-truyen-audio.html` về điện thoại và mở bằng Chrome.
2. Trong **Cài đặt kết nối máy chủ**, nhập URL Render (ví dụ `https://hikari-truyen-audio.onrender.com`). Không thêm dấu `/` ở cuối.
3. Nếu đã đặt `API_KEY` trên Render, nhập cùng mã vào ô **Mã API**.
4. Bấm **Lưu cài đặt** rồi **Kiểm tra kết nối**.
5. Nhập link chương truyện và sử dụng.

## Deploy backend miễn phí trên Render

### A. Đưa mã nguồn lên GitHub

1. Đăng nhập https://github.com và tạo repository mới.
2. Giải nén ZIP này.
3. Đưa toàn bộ nội dung bên trong thư mục `hikari-truyen-audio-backend` lên repository, giữ nguyên cấu trúc:

```text
server.js
package.json
render.yaml
.node-version
lib/
  extractor.js
  chunker.js
public/
  index.html
```

Không tải `node_modules` lên GitHub. Không đưa mã API bí mật vào file mã nguồn.

### B. Tạo Web Service trên Render

1. Đăng nhập https://render.com.
2. Chọn **New → Web Service**, kết nối GitHub và chọn repository vừa tạo.
3. Runtime: **Node**.
4. Build Command: `npm install`.
5. Start Command: `npm start`.
6. Chọn Free để thử nghiệm rồi nhấn Deploy.
7. Chờ trạng thái deploy thành công. Render cung cấp URL dạng `https://ten-dich-vu.onrender.com`.

Ứng dụng đọc cổng từ `PORT` và bind `0.0.0.0`, tương thích với yêu cầu Web Service của Render.

### C. (Khuyến nghị) Bật mã API riêng

Nếu chỉ dùng cá nhân, bạn nên đặt mã truy cập để người lạ khó gọi ké backend:

1. Vào Render → dịch vụ của bạn → **Environment**.
2. Thêm biến `API_KEY` với một chuỗi bí mật dài do bạn tự tạo (không dùng mật khẩu cá nhân).
3. Lưu thay đổi và chờ Render deploy lại.
4. Mở giao diện, nhập đúng chuỗi đó tại ô **Mã API** rồi bấm Lưu cài đặt.

Nếu không tạo `API_KEY`, để ô mã API trống. Lưu ý mã được nhập trong trình duyệt nên đây là lớp hạn chế truy cập cơ bản, không phải hệ thống tài khoản/người dùng hoàn chỉnh.

### D. Kiểm tra backend

Mở địa chỉ sau, thay bằng URL Render của bạn:

```text
https://ten-dich-vu.onrender.com/api/health
```

Kết quả mong đợi có dạng JSON với `"status":"ok"` và `"voice":"vi-VN-HoaiMyNeural"`.

## Chạy trên máy tính để kiểm tra cục bộ

Cần Node.js 20–24 và kết nối Internet:

```bash
npm install
npm start
```

Mở `http://localhost:3000`.

## API

- `GET /api/health`: kiểm tra trạng thái backend.
- `POST /api/chapter` với JSON `{ "url": "https://..." }`: trả title, text, chunks và nextUrl.
- `POST /api/tts` với JSON `{ "text": "..." }`: trả audio/mpeg.
- Nếu bật `API_KEY`, gửi header `X-App-Key: <API_KEY>`.

## Giới hạn cần biết

- Edge TTS cần Internet ở máy chủ. Dịch vụ Edge TTS là dịch vụ trực tuyến của Microsoft, không phải mô hình chạy offline.
- Trang bắt đăng nhập, CAPTCHA, chặn bot hoặc dựng nội dung hoàn toàn bằng JavaScript có thể không trích xuất được.
- Trình trích xuất dùng bộ chọn nội dung chung và Mozilla Readability; một vài website cần bộ chọn CSS riêng.
- Chỉ dùng với nội dung mà bạn có quyền truy cập và sử dụng; hãy tôn trọng bản quyền và điều khoản của website nguồn.
- Render Free có thể đưa Web Service về trạng thái ngủ sau một thời gian không có yêu cầu; lần gọi đầu tiên có thể chậm do khởi động lại. Bộ nhớ tạm của máy chủ không được dùng để lưu thư viện audio lâu dài.
