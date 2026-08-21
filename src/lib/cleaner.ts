/**
 * Text cleaning utilities applied before chunking.
 *
 * Designed to be called on the raw flat-text output of any loader (JSON,
 * plain-text, email, etc.) before it enters the chunker.  All transforms
 * are pure and stateless.
 */

// ── Regex constants ───────────────────────────────────────────────────────────

/**
 * C0/C1 control characters EXCEPT the ones we want to keep:
 *   \t (0x09), \n (0x0A), \r (0x0D)
 * This catches things like null bytes, BEL, BS, form-feed, ESC, DEL, etc.
 */
const CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g;

/**
 * Common noisy Markdown constructs that don't add semantic value after
 * extraction:
 *  - Fenced code block delimiters (```lang ... ```)
 *  - Horizontal rules (--- / *** / ___)
 *  - HTML tags
 *  - Markdown link syntax [text](url) → keep only the text
 *  - Markdown image syntax ![alt](url) → drop entirely
 *  - Bold/italic markers (* / ** / _ / __)
 *  - Inline code backticks (` ... `)
 *  - ATX heading markers (# / ## / …)
 */
const MD_CODE_FENCE = /^```[^\n]*\n([\s\S]*?)```/gm;
const MD_HORIZONTAL_RULE = /^(?:---|\*\*\*|___)\s*$/gm;
const HTML_TAG = /<[^>]+>/g;
const MD_IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;
const MD_LINK = /\[([^\]]+)\]\([^)]*\)/g;
const MD_BOLD_ITALIC = /\*{1,3}|_{1,3}/g;
const MD_INLINE_CODE = /`[^`\n]+`/g;
const MD_HEADING = /^#{1,6}\s+/gm;

// Collapse multiple blank lines into at most two (one paragraph break)
const EXCESSIVE_BLANK_LINES = /\n{3,}/g;

// Collapse runs of horizontal whitespace (spaces/tabs) into a single space
const HORIZONTAL_WHITESPACE_RUN = /[^\S\n]+/g;

// Trailing whitespace at end of each line
const LINE_TRAILING_WHITESPACE = /[ \t]+$/gm;

// Windows-style line endings → Unix
const CRLF = /\r\n?/g;

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Clean raw text before it is chunked and embedded.
 *
 * Transformations applied in order:
 * 1. Normalise line endings to `\n`.
 * 2. Strip C0/C1 control characters (null bytes, BEL, ESC, etc.).
 * 3. Strip Markdown noise: headings markers, bold/italic, inline code,
 *    images, convert links to bare text, strip fenced code-block delimiters
 *    (keep the code body), horizontal rules, HTML tags.
 * 4. Strip trailing whitespace from each line.
 * 5. Collapse horizontal whitespace runs to a single space.
 * 6. Collapse runs of 3+ blank lines to 2.
 * 7. Trim leading/trailing whitespace from the entire string.
 *
 * @param input - Raw text, potentially dirty.
 * @returns     - Clean, normalised text ready for chunking.
 */
export function cleanText(input: string): string {
  if (!input) return '';

  let text = input;

  // 1. Normalise line endings
  text = text.replace(CRLF, '\n');

  // 2. Remove control characters
  text = text.replace(CONTROL_CHARS, '');

  // 3. Strip Markdown noise
  // Strip fenced code blocks — keep content, remove delimiters
  text = text.replace(MD_CODE_FENCE, '$1');
  // Strip heading markers (# Heading → Heading)
  text = text.replace(MD_HEADING, '');
  // Strip images entirely (no semantic value after extraction)
  text = text.replace(MD_IMAGE, '');
  // Convert links to bare text ([label](url) → label)
  text = text.replace(MD_LINK, '$1');
  // Strip bold/italic markers
  text = text.replace(MD_BOLD_ITALIC, '');
  // Strip inline code backticks (keep the content)
  text = text.replace(MD_INLINE_CODE, (match) => match.replace(/`/g, ''));
  // Strip horizontal rules
  text = text.replace(MD_HORIZONTAL_RULE, '');
  // Strip HTML tags
  text = text.replace(HTML_TAG, '');

  // 4. Strip trailing whitespace per line
  text = text.replace(LINE_TRAILING_WHITESPACE, '');

  // 5. Collapse horizontal whitespace runs
  text = text.replace(HORIZONTAL_WHITESPACE_RUN, ' ');

  // 6. Collapse excessive blank lines
  text = text.replace(EXCESSIVE_BLANK_LINES, '\n\n');

  // 7. Final trim
  return text.trim();
}
