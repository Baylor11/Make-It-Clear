/**
 * Deduplicates and merges finalized speech recognition segments in chronological order.
 * Handles consecutive identical chunks and cumulative prefix expansions emitted by
 * certain Chromium/WebKit SpeechRecognition engines without inventing words.
 */
export function mergeFinalSpeechSegments(segments: string[]): string {
  let result = '';
  let lastChunk = '';

  for (const raw of segments) {
    const seg = raw.trim();
    if (!seg) continue;

    // Exact duplicate of previous finalized chunk
    if (seg === lastChunk) {
      continue;
    }

    // Cumulative prefix expansion: e.g. result="把它", next seg="把它改成红色"
    if (result.length > 0 && seg.startsWith(result)) {
      result = seg;
      lastChunk = seg;
      continue;
    }

    // Last chunk prefix expansion: e.g. lastChunk="改成", next seg="改成红色"
    if (lastChunk.length > 0 && seg.startsWith(lastChunk) && result.endsWith(lastChunk)) {
      result = result.slice(0, result.length - lastChunk.length) + seg;
      lastChunk = seg;
      continue;
    }

    // Ignore if seg is already a trailing suffix just committed
    if (lastChunk.length >= 2 && result.endsWith(seg)) {
      continue;
    }

    // Add single ASCII space only between two Latin/digit tokens
    const needsAsciiSpace =
      result.length > 0 &&
      /[A-Za-z0-9]$/.test(result) &&
      /^[A-Za-z0-9]/.test(seg);

    result = needsAsciiSpace ? `${result} ${seg}` : `${result}${seg}`;
    lastChunk = seg;
  }

  return result;
}

export interface TextCursorRange {
  start: number;
  end: number;
}

/**
 * Inserts finalized transcript into `currentText` without overwriting existing characters:
 * - Empty `currentText` -> fills directly
 * - Valid cursor offset -> inserts at cursor end (preserving any selected text so nothing is overwritten)
 * - Unknown cursor -> appends to the end
 */
export function insertTranscriptAtCursor(
  currentText: string,
  transcript: string,
  cursor?: TextCursorRange | null
): string {
  const cleaned = transcript.trim();
  if (!cleaned) {
    return currentText;
  }

  if (currentText.length === 0) {
    return cleaned;
  }

  if (
    cursor &&
    typeof cursor.end === 'number' &&
    !Number.isNaN(cursor.end) &&
    cursor.end >= 0 &&
    cursor.end <= currentText.length
  ) {
    const pos = cursor.end;
    return `${currentText.slice(0, pos)}${cleaned}${currentText.slice(pos)}`;
  }

  return `${currentText}${cleaned}`;
}
