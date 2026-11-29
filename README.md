# Chinese Novel Audio Studio

Bộ khởi đầu gồm giao diện HTML, Cloudflare Worker và dịch vụ FastAPI/Crawl4AI. Đây là mã nguồn tích hợp thật: API chỉ hoạt động sau khi bạn tự triển khai backend và cấu hình key. Không có API key mẫu.

## Thành phần

- `index.html`: giao diện Android, lấy URL, dịch, tạo audio, thư viện IndexedDB.
- `worker.js`: API gateway; Jina Reader; Gemini/OpenAI translation; OpenAI TTS; FPT TTS.
- `crawl4ai_server.py`: fallback crawler cho trang động bằng Crawl4AI.
- `wrangler.toml`: cấu hình Cloudflare Wrangler.

## 1. Triển khai Worker

Cài Node.js và Wrangler:
```bash
npm install -g wrangler
wrangler login
cd chinese_novel_audio_studio
wrangler deploy
```
Thêm secret (chỉ thêm key mà bạn đã đăng ký):
```bash
wrangler secret put GEMINI_API_KEY
wrangler secret put OPENAI_API_KEY
wrangler secret put FPT_API_KEY
wrangler secret put JINA_API_KEY
wrangler secret put APP_TOKEN
wrangler secret put FASTAPI_URL
wrangler secret put FASTAPI_TOKEN
```
`APP_TOKEN` là token tùy chọn để bảo vệ endpoint. Nếu bật, nhập cùng token vào giao diện HTML. Cấu hình model tùy chọn qua Worker vars/secrets: `GEMINI_MODEL`, `OPENAI_TRANSLATE_MODEL`, `OPENAI_TTS_MODEL`.

Kiểm tra `https://TEN-WORKER.workers.dev/health`. Sau đó nhập URL này trong tab **API & cài đặt** của app.

## 2. Dịch

Worker hỗ trợ:
- Gemini: `GEMINI_API_KEY`, model mặc định `gemini-2.5-flash`.
- OpenAI: `OPENAI_API_KEY`, model mặc định `gpt-4.1-mini`.
- Tùy chỉnh tương thích OpenAI: `CUSTOM_TRANSLATE_API_KEY` và `CUSTOM_TRANSLATE_BASE_URL` (đặt trong secrets/vars). Adapter này dùng endpoint `/chat/completions`.

Để bật custom provider trong dropdown HTML, bổ sung option tương ứng; endpoint hiện đã có adapter.

## 3. TTS

### OpenAI
Cấu hình `OPENAI_API_KEY`. Voice mặc định `alloy`; model mặc định `gpt-4o-mini-tts`. Kiểm tra tài liệu model, ngôn ngữ và giới hạn đầu vào trước khi chạy hàng loạt. Speech API có giới hạn đầu vào, nên với chương dài cần chia thành đoạn nhỏ và ghép audio.

### FPT.AI
Cấu hình `FPT_API_KEY`. Voice ID ví dụ: `banmai`, `lannhi`, `leminh`, `myan`, `thuminh`, `giahuy`, `linhsan`. FPT trả tác vụ bất đồng bộ/URL audio; mẫu Worker trả JSON trạng thái 202 chứ không giả vờ là file MP3. Cần thêm bước polling/tải file theo tài liệu FPT để hoàn thiện pipeline tự động.

## 4. Crawl4AI fallback

Trên máy chủ Linux/VPS có Docker và Chromium:
```bash
pip install -r requirements.txt
crawl4ai-setup
export FASTAPI_TOKEN='một-token-dài-ngẫu-nhiên'
uvicorn crawl4ai_server:app --host 0.0.0.0 --port 8000
```
Đặt `FASTAPI_URL=https://your-crawl-service.example` và `FASTAPI_TOKEN` ở Worker. Không nên chạy FastAPI crawler trên điện thoại Android. Triển khai trên VPS/Render/Railway có hỗ trợ browser dependencies.

## 5. Mở HTML

Mở `index.html` trên điện thoại để xem giao diện. Để gọi backend ổn định, nên host HTML qua HTTPS (Cloudflare Pages hoặc static hosting). Nhập Worker URL trong **API & cài đặt**.

## Giới hạn của bản khởi đầu

- Tạo TTS OpenAI hiện gửi cả văn bản một lần; chương dài hơn giới hạn của nhà cung cấp cần triển khai chia đoạn + ghép bằng FFmpeg ở backend.
- FPT adapter hiện nhận URL tác vụ và trả trạng thái 202; chưa polling tự động.
- Chưa có bộ tự nhận diện website chuyên biệt. Jina Reader thử trước, Crawl4AI chỉ chạy fallback khi FastAPI đã cấu hình.
- Một số website chặn bot, yêu cầu đăng nhập, CAPTCHA hoặc nội dung trả phí sẽ không lấy được. Chỉ truy cập nội dung bạn có quyền sử dụng.
- Thư viện nằm trên trình duyệt hiện tại. Sao lưu JSON chỉ chứa metadata/văn bản; file audio không được nhúng vào JSON để tránh file quá lớn. Hãy tải MP3 riêng.
- CORS được mở theo Origin gọi tới Worker. Với triển khai công khai, nên giới hạn origin, bật APP_TOKEN, rate limit và quota để tránh lạm dụng.

## API routes
- `GET /health`
- `POST /api/extract` `{ "url": "https://..." }`
- `POST /api/translate` `{ "provider":"gemini|openai", "text":"...", "style":"...", "glossary":"..." }`
- `POST /api/tts` `{ "provider":"openai|fpt", "text":"...", "voice":"alloy", "speed":1, "format":"mp3" }`

## Tài liệu chính thức
- Jina Reader: https://jina.ai/reader/
- Cloudflare Worker secrets: https://developers.cloudflare.com/workers/configuration/secrets/
- Crawl4AI: https://docs.crawl4ai.com/
- OpenAI Speech: https://developers.openai.com/api/docs/guides/text-to-speech
- FPT.AI TTS: https://docs.fpt.ai/docs/en/speech/api/text-to-speech/
