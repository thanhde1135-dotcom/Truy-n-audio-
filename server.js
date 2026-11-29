'use strict';

const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { EdgeTTS } = require('node-edge-tts');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, timingSafeEqual } = require('node:crypto');
const { extractChapter } = require('./lib/extractor');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const VOICE = 'vi-VN-HoaiMyNeural';
const MAX_TTS_CHARS = 900;
const API_KEY = process.env.API_KEY || '';

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));

// HTML có thể được mở bằng file:// hoặc host tĩnh riêng nên API cần CORS.
// Không dùng cookie; nếu cần hạn chế người lạ, đặt API_KEY trong hosting.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-App-Key');
  res.setHeader('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '1mb' }));

function checkApiKey(req, res, next) {
  if (!API_KEY) return next();
  const supplied = String(req.get('X-App-Key') || '');
  const a = Buffer.from(supplied);
  const b = Buffer.from(API_KEY);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Mã truy cập API chưa đúng. Hãy kiểm tra mã trong phần cài đặt.' });
  }
  next();
}

const chapterLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Bạn gửi yêu cầu quá nhanh. Vui lòng thử lại sau một phút.' }
});

const ttsLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 35,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Bạn tạo audio quá nhanh. Vui lòng đợi một chút rồi thử lại.' }
});

app.get('/api/health', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'ok', app: 'Hikari Truyện Audio', voice: VOICE, apiKeyRequired: Boolean(API_KEY) });
});

app.post('/api/chapter', checkApiKey, chapterLimiter, async (req, res) => {
  try {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!url) return res.status(400).json({ error: 'Vui lòng nhập link chương truyện.' });
    if (url.length > 2048) return res.status(400).json({ error: 'Đường link quá dài.' });
    const chapter = await extractChapter(url);
    res.set('Cache-Control', 'no-store');
    return res.json(chapter);
  } catch (error) {
    console.error('[chapter]', error?.message || error);
    return res.status(422).json({ error: error.message || 'Không thể trích xuất chương truyện.' });
  }
});

app.post('/api/tts', checkApiKey, ttsLimiter, async (req, res) => {
  let tempDir;
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) return res.status(400).json({ error: 'Không có văn bản cần đọc.' });
    if (text.length > MAX_TTS_CHARS) {
      return res.status(400).json({ error: `Mỗi đoạn chỉ được tối đa ${MAX_TTS_CHARS} ký tự.` });
    }

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-audio-'));
    const audioPath = path.join(tempDir, `${randomUUID()}.mp3`);
    const tts = new EdgeTTS({
      voice: VOICE,
      lang: 'vi-VN',
      outputFormat: 'audio-24khz-96kbitrate-mono-mp3',
      rate: '+0%',
      pitch: '+0Hz',
      volume: '+0%',
      timeout: 90000
    });

    await tts.ttsPromise(text, audioPath);
    const audioBuffer = await fs.readFile(audioPath);
    if (!audioBuffer.length) throw new Error('Edge TTS trả về audio rỗng.');

    res.set({
      'Content-Type': 'audio/mpeg',
      'Content-Length': String(audioBuffer.length),
      'Cache-Control': 'no-store'
    });
    return res.send(audioBuffer);
  } catch (error) {
    console.error('[tts]', error?.message || error);
    if (!res.headersSent) {
      return res.status(502).json({
        error: 'Không tạo được audio bằng Edge TTS. Hãy kiểm tra kết nối mạng hoặc thử lại sau.',
        detail: process.env.NODE_ENV === 'development' ? String(error?.message || error) : undefined
      });
    }
  } finally {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
});

app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
app.get('*', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Hikari Truyện Audio đang chạy ở cổng ${PORT}`);
  console.log(`Giọng đọc: ${VOICE}`);
  console.log(`Bảo vệ API bằng API_KEY: ${API_KEY ? 'đã bật' : 'chưa bật'}`);
});
