const NO_LINE_START_PUNCT = new Set([
  '，',
  '。',
  '！',
  '？',
  '、',
  '；',
  '：',
  '）',
  '》',
  '】',
  '”',
  '’',
  ',',
  '.',
  '!',
  '?',
  ';',
  ':',
  ')',
  ']',
  '}',
]);

/**
 * Tokenizes text into CJK characters, whitespace runs, or ASCII word chunks
 * so line wrapping respects English word boundaries while wrapping Chinese smoothly.
 */
function tokenizeParagraph(paragraph: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < paragraph.length) {
    const ch = paragraph[i];
    // ASCII word / number / URL chunk
    if (/[A-Za-z0-9_./:@#%-]/.test(ch)) {
      let j = i + 1;
      while (j < paragraph.length && /[A-Za-z0-9_./:@#%-]/.test(paragraph[j])) {
        j++;
      }
      tokens.push(paragraph.slice(i, j));
      i = j;
    } else {
      tokens.push(ch);
      i++;
    }
  }
  return tokens;
}

/**
 * Wraps arbitrary Chinese/English mixed text with explicit newline support.
 */
export function wrapMixedText(
  text: string,
  maxWidth: number,
  measureWidth: (str: string) => number
): string[] {
  const normalized = text.replace(/\r\n/g, '\n');
  const paragraphs = normalized.split('\n');
  const result: string[] = [];

  const safeMaxWidth = Math.max(40, maxWidth);

  for (const para of paragraphs) {
    if (para.length === 0) {
      result.push('');
      continue;
    }

    const tokens = tokenizeParagraph(para);
    let currentLine = '';

    for (const token of tokens) {
      // Skip leading spaces on wrapped lines
      if (currentLine.length === 0 && token === ' ') {
        continue;
      }

      const candidate = currentLine + token;
      if (measureWidth(candidate) <= safeMaxWidth) {
        currentLine = candidate;
        continue;
      }

      // Avoid putting closing punctuation alone at start of next line if it nearly fits
      if (
        token.length === 1 &&
        NO_LINE_START_PUNCT.has(token) &&
        currentLine.length > 1 &&
        measureWidth(candidate) <= safeMaxWidth * 1.08
      ) {
        currentLine = candidate;
        continue;
      }

      // If single long ASCII token itself exceeds maxWidth, break character by character
      if (measureWidth(token) > safeMaxWidth) {
        for (const char of token) {
          if (measureWidth(currentLine + char) <= safeMaxWidth || currentLine.length === 0) {
            currentLine += char;
          } else {
            result.push(currentLine);
            currentLine = char;
          }
        }
      } else {
        if (currentLine.length > 0) {
          result.push(currentLine);
        }
        currentLine = token === ' ' ? '' : token;
      }
    }

    if (currentLine.length > 0) {
      result.push(currentLine);
    }
  }

  return result.length > 0 ? result : [''];
}
