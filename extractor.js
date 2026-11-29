'use strict';

const dns = require('node:dns/promises');
const ipaddr = require('ipaddr.js');
const { JSDOM } = require('jsdom');
const { Readability } = require('@mozilla/readability');
const { splitTextIntoChunks } = require('./chunker');

const MAX_HTML_BYTES = 4 * 1024 * 1024;
const MAX_CHAPTER_CHARS = 180000;
const REQUEST_TIMEOUT_MS = 18000;
const REDIRECT_LIMIT = 5;

const REMOVE_SELECTORS = [
  'script', 'style', 'noscript', 'svg', 'canvas', 'iframe', 'form', 'button',
  'nav', 'footer', 'header', 'aside', 'input', 'select', 'textarea',
  '[aria-hidden="true"]', '[hidden]',
  '.ads', '.ad', '.advert', '.advertisement', '.banner', '.popup',
  '.menu', '.navbar', '.navigation', '.breadcrumb', '.pagination',
  '.comment', '.comments', '.social', '.share', '.related', '.recommend',
  '.footer', '.header', '.sidebar', '.toolbar', '.login', '.register',
  '[id*="ad-"]', '[class*="advert"]', '[id*="banner"]', '[class*="banner"]',
  '[id*="comment"]', '[class*="comment"]', '[id*="sidebar"]', '[class*="sidebar"]'
];

function isPublicAddress(address) {
  try {
    const parsed = ipaddr.parse(address);
    return parsed.range() === 'unicast';
  } catch {
    return false;
  }
}

async function validatePublicHttpUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Đường link không hợp lệ.');
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Chỉ hỗ trợ đường link bắt đầu bằng http:// hoặc https://.');
  }
  if (url.username || url.password) {
    throw new Error('Không hỗ trợ URL có thông tin đăng nhập.');
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error('Địa chỉ máy chủ nội bộ không được phép truy cập.');
  }

  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('Không phân giải được tên miền của đường link.');
  }
  if (!addresses.length || addresses.some((item) => !isPublicAddress(item.address))) {
    throw new Error('Đường link trỏ đến địa chỉ mạng riêng hoặc không công khai nên bị chặn.');
  }

  url.hash = '';
  return url;
}

async function readResponseWithLimit(response, maxBytes) {
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > maxBytes) {
    throw new Error('Trang web quá lớn, ứng dụng đã dừng tải để tránh dùng quá nhiều bộ nhớ.');
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('Trang web vượt quá giới hạn dung lượng cho phép.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }

  return Buffer.concat(chunks, total);
}

async function downloadHtml(startUrl) {
  let currentUrl = await validatePublicHttpUrl(startUrl);

  for (let attempt = 0; attempt <= REDIRECT_LIMIT; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.7'
        }
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) throw new Error('Trang web chuyển hướng nhưng không cung cấp địa chỉ đích.');
        if (attempt === REDIRECT_LIMIT) throw new Error('Trang web chuyển hướng quá nhiều lần.');
        currentUrl = await validatePublicHttpUrl(new URL(location, currentUrl).href);
        continue;
      }

      if (!response.ok) {
        throw new Error(`Trang nguồn trả về lỗi HTTP ${response.status}. Trang có thể yêu cầu đăng nhập hoặc chặn truy cập tự động.`);
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
        throw new Error('Đường link không trỏ đến trang HTML.');
      }

      const buffer = await readResponseWithLimit(response, MAX_HTML_BYTES);
      const html = buffer.toString('utf8');
      if (!html.trim()) throw new Error('Trang web không có nội dung HTML.');
      return { html, finalUrl: currentUrl.href };
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('Trang web phản hồi quá lâu (quá 18 giây).');
      if (error.message) throw error;
      throw new Error('Không thể tải trang web. Trang có thể chặn máy chủ hoặc đang gặp lỗi mạng.');
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Không thể tải trang từ đường link này.');
}

function cleanDocument(document) {
  for (const selector of REMOVE_SELECTORS) {
    document.querySelectorAll(selector).forEach((node) => node.remove());
  }
}

function elementToText(root) {
  if (!root) return '';
  const output = [];
  const blockTags = new Set([
    'ADDRESS', 'ARTICLE', 'BLOCKQUOTE', 'DIV', 'FIGCAPTION', 'H1', 'H2', 'H3', 'H4',
    'LI', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TR', 'UL'
  ]);

  function walk(node) {
    if (node.nodeType === 3) {
      output.push(node.nodeValue || '');
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      const tag = node.tagName;
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'IFRAME', 'BUTTON'].includes(tag)) return;
      if (tag === 'BR') {
        output.push('\n');
        return;
      }
      if (blockTags.has(tag)) output.push('\n');
    }
    for (const child of node.childNodes) walk(child);
    if (node.nodeType === 1 && blockTags.has(node.tagName)) output.push('\n');
  }

  walk(root);
  return normalizeText(output.join(''));
}

function normalizeText(value) {
  return String(value || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\t\f\v ]+\n/g, '\n')
    .replace(/\n[\t ]+/g, '\n')
    .replace(/[\t ]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n[ ]+\n/g, '\n\n')
    .trim();
}

function findBestContent(document) {
  const selectors = [
    '#chapter-content', '#chapter_content', '.chapter-content', '.chapter_content',
    '.chapter-c', '.read-content', '.reading-content', '.txt-content',
    '[itemprop="articleBody"]', '.entry-content', '.article-content',
    '.book-content', '.content-body', 'article', 'main', '#content', '.content'
  ];

  let best = null;
  let bestScore = 0;

  for (let index = 0; index < selectors.length; index += 1) {
    const selector = selectors[index];
    for (const element of document.querySelectorAll(selector)) {
      const text = elementToText(element);
      if (text.length < 180) continue;
      // Selector chuyên biệt được ưu tiên nhẹ; phần quá dài vẫn phải đủ nội dung.
      const priority = Math.max(0, 18 - index);
      const score = text.length + priority * 120;
      if (score > bestScore) {
        best = { text, element };
        bestScore = score;
      }
    }
  }

  return best;
}

function findNextChapter(document, pageUrl) {
  const links = Array.from(document.querySelectorAll('a[href]'));
  const relNext = links.find((link) => (link.getAttribute('rel') || '').toLowerCase().split(/\s+/).includes('next'));
  if (relNext) {
    try { return new URL(relNext.getAttribute('href'), pageUrl).href; } catch { /* continue */ }
  }

  const patterns = [
    /chương\s*(sau|tiếp|kế tiếp|tiếp theo)/i,
    /đọc\s*tiếp/i,
    /next\s*(chapter|page)?/i,
    /下一章|下一页/
  ];

  const candidates = links.map((link) => {
    const label = `${link.textContent || ''} ${link.getAttribute('title') || ''} ${link.className || ''} ${link.id || ''}`.trim();
    let score = patterns.some((pattern) => pattern.test(label)) ? 10 : 0;
    if (/next/i.test(link.className || '') || /next/i.test(link.id || '')) score += 5;
    if (!score) return null;
    try {
      const url = new URL(link.getAttribute('href'), pageUrl);
      if (!['http:', 'https:'].includes(url.protocol)) return null;
      if (url.href === pageUrl) return null;
      return { url: url.href, score };
    } catch {
      return null;
    }
  }).filter(Boolean).sort((a, b) => b.score - a.score);

  return candidates[0]?.url || null;
}

async function extractChapter(pageUrl) {
  const { html, finalUrl } = await downloadHtml(pageUrl);
  const dom = new JSDOM(html, { url: finalUrl, contentType: 'text/html' });
  const document = dom.window.document;

  const titleFromPage = document.querySelector('h1')?.textContent?.trim()
    || document.querySelector('title')?.textContent?.trim()
    || 'Chương truyện';
  const nextUrl = findNextChapter(document, finalUrl);

  const cleanedDocument = document.cloneNode(true);
  cleanDocument(cleanedDocument);
  const targeted = findBestContent(cleanedDocument);

  let readabilityArticle = null;
  try {
    const cloneForReadability = document.cloneNode(true);
    readabilityArticle = new Readability(cloneForReadability, { charThreshold: 180 }).parse();
  } catch {
    readabilityArticle = null;
  }

  let text = targeted?.text || '';
  if (readabilityArticle?.content) {
    const articleDom = new JSDOM(readabilityArticle.content);
    const articleText = elementToText(articleDom.window.document.body);
    if (articleText.length > text.length) text = articleText;
    articleDom.window.close();
  }

  // Nếu Readability không nhận diện được trang truyện, thử phần tử body đã loại menu/quảng cáo.
  if (text.length < 180) {
    text = elementToText(cleanedDocument.body);
  }

  // Bỏ một số dòng điều hướng thường bị lẫn vào cuối nội dung.
  text = text
    .split('\n')
    .filter((line) => !/^(mục lục|chương trước|chương sau|đọc tiếp|bình luận|đăng nhập|đăng ký)$/i.test(line.trim()))
    .join('\n')
    .trim();

  dom.window.close();

  if (text.length < 120) {
    throw new Error('Không tìm thấy nội dung chương đủ dài. Trang có thể dùng JavaScript để tải truyện, yêu cầu đăng nhập hoặc có cấu trúc chưa được nhận diện.');
  }
  if (text.length > MAX_CHAPTER_CHARS) {
    throw new Error(`Nội dung chương quá dài (giới hạn ${MAX_CHAPTER_CHARS.toLocaleString('vi-VN')} ký tự).`);
  }

  const chunks = splitTextIntoChunks(text, 900);
  if (!chunks.length) throw new Error('Không thể tách nội dung chương thành đoạn đọc.');

  return {
    title: (readabilityArticle?.title || titleFromPage).replace(/\s+/g, ' ').trim().slice(0, 240),
    url: finalUrl,
    nextUrl,
    text,
    chunks,
    charCount: text.length,
    chunkCount: chunks.length
  };
}

module.exports = { extractChapter };
