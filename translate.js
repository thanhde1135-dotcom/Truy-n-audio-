'use strict';

// Dịch mọi ngôn ngữ sang tiếng Việt.
// - Mặc định dùng điểm cuối miễn phí của Google Translate (không cần khóa, không chính thức).
// - Nếu đặt biến GOOGLE_TRANSLATE_API_KEY trên Render, sẽ dùng Cloud Translation API chính thức (ổn định hơn).

const API_KEY = process.env.GOOGLE_TRANSLATE_API_KEY || '';
const PIECE_CHARS = 1800;
const MAX_TRANSLATE_CHARS = 40000;
const CONCURRENCY = 4;
const TIMEOUT_MS = 15000;

function splitPieces(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const parts = [];
  for (const line of lines) {
    if (line.length <= PIECE_CHARS) { parts.push(line); continue; }
    const sentences = line.split(/(?<=[.!?。！？…])\s*/);
    let cur = '';
    for (const s of sentences) {
      if (cur && (cur + s).length > PIECE_CHARS) { parts.push(cur); cur = ''; }
      let rest = s;
      while (rest.length > PIECE_CHARS) { parts.push(rest.slice(0, PIECE_CHARS)); rest = rest.slice(PIECE_CHARS); }
      cur += rest;
    }
    if (cur) parts.push(cur);
  }
  const pieces = [];
  let buf = '';
  for (const p of parts) {
    if (buf && buf.length + p.length + 1 > PIECE_CHARS) { pieces.push(buf); buf = p; }
    else buf = buf ? `${buf}\n${p}` : p;
  }
  if (buf) pieces.push(buf);
  return pieces;
}

async function callTranslate(piece) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    if (API_KEY) {
      const res = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(API_KEY)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: piece, target: 'vi', format: 'text' }),
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const t = data?.data?.translations?.[0];
      if (!t) throw new Error('Phản hồi dịch rỗng');
      return { text: t.translatedText, lang: t.detectedSourceLanguage || 'auto' };
    }
    const res = await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=vi&dt=t', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: `q=${encodeURIComponent(piece)}`,
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data?.[0])) throw new Error('Phản hồi dịch không hợp lệ');
    return { text: data[0].map((seg) => seg?.[0] || '').join(''), lang: data[2] || 'auto' };
  } finally {
    clearTimeout(timer);
  }
}

async function translatePiece(piece) {
  try { return await callTranslate(piece); }
  catch { return await callTranslate(piece); } // thử lại một lần
}

async function translateToVietnamese(input) {
  const original = String(input || '').trim();
  if (!original) return { text: original, sourceLang: null, translated: false, truncated: false };

  let pieces = splitPieces(original);
  let truncated = false;
  let total = 0;
  const kept = [];
  for (const p of pieces) {
    if (total + p.length > MAX_TRANSLATE_CHARS) { truncated = true; break; }
    kept.push(p); total += p.length;
  }
  pieces = kept.length ? kept : pieces.slice(0, 1);

  let first;
  try { first = await translatePiece(pieces[0]); }
  catch (error) { throw new Error('Không dịch được văn bản (dịch vụ dịch đang bận hoặc chặn). Hãy thử lại sau hoặc tắt chế độ dịch.'); }

  if (String(first.lang).toLowerCase().startsWith('vi')) {
    return { text: original, sourceLang: 'vi', translated: false, truncated: false };
  }

  const results = new Array(pieces.length);
  results[0] = first.text;
  let next = 1;
  async function worker() {
    while (next < pieces.length) {
      const i = next; next += 1;
      try { results[i] = (await translatePiece(pieces[i])).text; }
      catch { throw new Error('Dịch bị gián đoạn giữa chừng. Hãy thử lại sau ít phút hoặc tắt chế độ dịch.'); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, pieces.length - 1)) }, worker));

  return { text: results.join('\n').trim(), sourceLang: first.lang, translated: true, truncated };
}

module.exports = { translateToVietnamese, splitPieces };
