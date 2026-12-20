import type { TextDirection } from './types';

// Unicode ranges for RTL scripts: Hebrew, Arabic, Persian/Farsi, Syriac, Thaana, NKo
const RTL_CHAR_REGEX = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_CHAR_REGEX = /[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0370-\u03FF]/;

/**
 * Strips fenced code blocks, inline code, URLs, and Markdown punctuation
 * before inspecting the natural language direction of a text segment.
 */
function stripNonProse(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#>*_\-[\]()|~]/g, ' ');
}

/**
 * Detects whether a prose string is primarily RTL (e.g., Persian/Arabic) or LTR.
 * Uses the first strong directional character (Unicode BiDi heuristic),
 * falling back to counting RTL vs LTR letters when mixed.
 */
export function detectTextDirection(text: string | undefined | null): TextDirection {
  if (!text) return 'ltr';
  const prose = stripNonProse(text).trim();
  if (!prose) return 'ltr';

  let rtlCount = 0;
  let ltrCount = 0;
  let firstStrong: TextDirection | null = null;

  for (const ch of prose) {
    if (RTL_CHAR_REGEX.test(ch)) {
      if (!firstStrong) firstStrong = 'rtl';
      rtlCount++;
    } else if (LTR_CHAR_REGEX.test(ch)) {
      if (!firstStrong) firstStrong = 'ltr';
      ltrCount++;
    }
    if (rtlCount + ltrCount >= 60) break;
  }

  if (rtlCount === 0 && ltrCount === 0) return 'ltr';
  if (rtlCount > 0 && ltrCount === 0) return 'rtl';
  if (ltrCount > 0 && rtlCount === 0) return 'ltr';

  // If Persian/Arabic makes up at least 30% of prose characters or appears first, treat as RTL
  if (firstStrong === 'rtl' || rtlCount / (rtlCount + ltrCount) >= 0.3) {
    return 'rtl';
  }
  return 'ltr';
}
