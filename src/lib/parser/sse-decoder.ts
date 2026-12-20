/**
 * Server-Sent Events (SSE) parser and OpenAI `delta_encoding` v1 state reassembler.
 *
 * Isolated in its own module so if OpenAI changes its streaming protocol,
 * contributors only need to update this file and `chatgpt-parser.ts`.
 */

export interface RawSseEvent {
  event?: string;
  data: string;
}

/**
 * Splits a complete SSE response body into structured events.
 */
export function parseSseEvents(rawStreamText: string): RawSseEvent[] {
  const events: RawSseEvent[] = [];
  const normalized = rawStreamText.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName: string | undefined;
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colonIdx = line.indexOf(':');
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      const rawVal = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
      const value = rawVal.startsWith(' ') ? rawVal.slice(1) : rawVal;

      if (field === 'event') {
        eventName = value;
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }

    if (dataLines.length > 0) {
      events.push({
        event: eventName,
        data: dataLines.join('\n'),
      });
    }
  }

  return events;
}

type JsonPatchOp = {
  p?: string;
  o?: 'add' | 'replace' | 'remove' | 'append' | 'patch' | 'truncate';
  v?: unknown;
};

/**
 * Applies OpenAI's v1 delta patch format onto a mutable root object.
 * Supports:
 * - { p: "", o: "add", v: { message: ..., conversation_id: ... } }
 * - { p: "/message/content/parts/0", o: "append", v: " world" }
 * - { o: "patch", v: [ ...ops ] }
 * - Shorthand { v: "chunk" } or { v: [ ...ops ] } (uses last string path)
 */
export class DeltaEncodingAssembler {
  public state: Record<string, unknown> = {};
  private lastPath = '/message/content/parts/0';

  apply(payload: unknown): void {
    if (!payload || typeof payload !== 'object') return;

    const record = payload as Record<string, unknown>;

    // Shorthand batch patch: { v: [ { p, o, v }, ... ] } without explicit o
    if (Array.isArray(record.v) && !record.p && (!record.o || record.o === 'patch')) {
      for (const item of record.v) {
        if (item && typeof item === 'object') {
          this.applyOp(item as JsonPatchOp);
        }
      }
      return;
    }

    // Shorthand string append: { v: "next token" }
    if (typeof record.v === 'string' && !record.p && !record.o) {
      this.applyOp({ p: this.lastPath, o: 'append', v: record.v });
      return;
    }

    // Standard single patch op: { p, o, v }
    if ('v' in record || 'o' in record || 'p' in record) {
      this.applyOp(record as JsonPatchOp);
    }
  }

  private applyOp(op: JsonPatchOp): void {
    const path = op.p ?? '';
    const operation = op.o ?? (typeof op.v === 'string' ? 'append' : 'replace');

    if (operation === 'patch' && Array.isArray(op.v)) {
      for (const sub of op.v) {
        if (sub && typeof sub === 'object') {
          this.applyOp(sub as JsonPatchOp);
        }
      }
      return;
    }

    // Root-level replacement/merge
    if (path === '' || path === '/') {
      if (op.v && typeof op.v === 'object' && !Array.isArray(op.v)) {
        this.state = deepMergeObjects(this.state, op.v as Record<string, unknown>);
      }
      return;
    }

    const segments = path
      .replace(/^\//, '')
      .split('/')
      .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));

    if (segments.length === 0) return;

    if (typeof op.v === 'string') {
      this.lastPath = path;
    }

    // Traverse / materialize intermediate containers
    let target: unknown = this.state;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      const nextSeg = segments[i + 1];
      const nextIsIndex = /^\d+$/.test(nextSeg);

      if (Array.isArray(target)) {
        const idx = Number(seg);
        if (target[idx] === undefined || target[idx] === null) {
          target[idx] = nextIsIndex ? [] : {};
        }
        target = target[idx];
      } else if (target && typeof target === 'object') {
        const obj = target as Record<string, unknown>;
        if (obj[seg] === undefined || obj[seg] === null) {
          obj[seg] = nextIsIndex ? [] : {};
        }
        target = obj[seg];
      } else {
        return;
      }
    }

    const lastSeg = segments[segments.length - 1];

    if (Array.isArray(target)) {
      const idx = Number(lastSeg);
      if (operation === 'remove') {
        target.splice(idx, 1);
      } else if (operation === 'append') {
        if (typeof target[idx] === 'string' && typeof op.v === 'string') {
          target[idx] = (target[idx] as string) + op.v;
        } else if (Array.isArray(target[idx]) && Array.isArray(op.v)) {
          (target[idx] as unknown[]).push(...op.v);
        } else {
          target[idx] = op.v;
        }
      } else if (operation === 'truncate' && typeof op.v === 'number') {
        if (typeof target[idx] === 'string') {
          target[idx] = (target[idx] as string).slice(0, op.v);
        }
      } else {
        target[idx] = op.v;
      }
    } else if (target && typeof target === 'object') {
      const obj = target as Record<string, unknown>;
      if (operation === 'remove') {
        delete obj[lastSeg];
      } else if (operation === 'append') {
        if (typeof obj[lastSeg] === 'string' && typeof op.v === 'string') {
          obj[lastSeg] = (obj[lastSeg] as string) + op.v;
        } else if (Array.isArray(obj[lastSeg]) && Array.isArray(op.v)) {
          (obj[lastSeg] as unknown[]).push(...op.v);
        } else if (Array.isArray(obj[lastSeg])) {
          (obj[lastSeg] as unknown[]).push(op.v);
        } else {
          obj[lastSeg] = op.v;
        }
      } else if (operation === 'truncate' && typeof op.v === 'number') {
        if (typeof obj[lastSeg] === 'string') {
          obj[lastSeg] = (obj[lastSeg] as string).slice(0, op.v);
        }
      } else {
        obj[lastSeg] = op.v;
      }
    }
  }
}

function deepMergeObjects(
  base: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, val] of Object.entries(patch)) {
    if (
      val &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      result[key] &&
      typeof result[key] === 'object' &&
      !Array.isArray(result[key])
    ) {
      result[key] = deepMergeObjects(
        result[key] as Record<string, unknown>,
        val as Record<string, unknown>
      );
    } else {
      result[key] = val;
    }
  }
  return result;
}
