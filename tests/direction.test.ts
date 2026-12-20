import { describe, expect, it } from 'vitest';
import { detectTextDirection } from '@/lib/direction';

describe('detectTextDirection', () => {
  it('detects English prose as LTR', () => {
    expect(detectTextDirection('Hello, how do I configure WXT?')).toBe('ltr');
  });

  it('detects Persian prose as RTL', () => {
    expect(detectTextDirection('سلام! چطور این افزونه را روی کروم نصب کنم؟')).toBe('rtl');
  });

  it('ignores fenced code blocks when detecting Persian explanation', () => {
    const mixed = [
      '```typescript',
      'const x = 42;',
      'console.log("hello world");',
      '```',
      'در این کد مقدار متغیر را چاپ می‌کنیم.',
    ].join('\n');
    expect(detectTextDirection(mixed)).toBe('rtl');
  });

  it('returns LTR for empty or code-only strings', () => {
    expect(detectTextDirection('')).toBe('ltr');
    expect(detectTextDirection('`const foo = 1;`')).toBe('ltr');
  });
});
