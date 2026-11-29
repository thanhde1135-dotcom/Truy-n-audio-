'use strict';

/**
 * Chia văn bản theo đoạn/câu để Edge TTS xử lý ổn định.
 * Ưu tiên giữ nguyên câu và đoạn văn; chỉ cắt theo từ khi một câu quá dài.
 */
function splitTextIntoChunks(input, maxChars = 900) {
  const text = String(input || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];

  const paragraphs = text
    .split(/\n{2,}/)
    .map((part) => part.replace(/[\t ]+/g, ' ').trim())
    .filter(Boolean);

  const chunks = [];
  let current = '';

  const pushCurrent = () => {
    const value = current.trim();
    if (value) chunks.push(value);
    current = '';
  };

  const addLongText = (value) => {
    // Tách theo câu trước. Giữ dấu câu ở cuối câu.
    const sentences = value.match(/[^.!?。！？…]+[.!?。！？…]*[”’"')\]]*|[.!?。！？…]+/g) || [value];

    for (const rawSentence of sentences) {
      const sentence = rawSentence.trim();
      if (!sentence) continue;

      if (sentence.length > maxChars) {
        pushCurrent();
        const words = sentence.split(/\s+/);
        let part = '';
        for (const word of words) {
          if (!part) {
            part = word;
          } else if ((part + ' ' + word).length <= maxChars) {
            part += ' ' + word;
          } else {
            chunks.push(part);
            part = word;
          }
        }
        if (part) chunks.push(part);
        continue;
      }

      if (!current) {
        current = sentence;
      } else if ((current + ' ' + sentence).length <= maxChars) {
        current += ' ' + sentence;
      } else {
        pushCurrent();
        current = sentence;
      }
    }
  };

  for (const paragraph of paragraphs) {
    // Một dòng/đoạn ngắn được ghép với đoạn trước nếu còn đủ chỗ.
    if (paragraph.length <= maxChars && current && (current + '\n\n' + paragraph).length <= maxChars) {
      current += '\n\n' + paragraph;
      continue;
    }

    if (paragraph.length <= maxChars) {
      pushCurrent();
      current = paragraph;
    } else {
      pushCurrent();
      addLongText(paragraph);
    }
  }

  pushCurrent();
  return chunks;
}

module.exports = { splitTextIntoChunks };
