/**
 * Streaming reader for the SDE's top-level JSON objects.
 *
 * Every reference-data member is one huge object keyed by id
 * (`{ "0": {...}, "681": {...} }`), and the largest ones are far too big for
 * `JSON.parse` (moons.json is ~290 MB). This reader walks the file as a stream
 * and hands back one entry at a time, so memory stays bounded by the size of a
 * single value instead of the whole table.
 *
 * The handler receives the raw key and, unless `parse: false`, the parsed
 * value. With `parse: false` the value text is skipped without building any JS
 * objects, which is all an id/count pass needs.
 */
import { createReadStream } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

const WS = new Set([0x20, 0x09, 0x0a, 0x0d]);
const QUOTE = 34;
const BACKSLASH = 92;
const COMMA = 44;
const COLON = 58;
const OPEN_OBJ = 123;
const CLOSE_OBJ = 125;
const OPEN_ARR = 91;
const CLOSE_ARR = 93;
const COMPACT_AT = 1 << 20;

export async function scanObjectFile(file, onEntry, options = {}) {
  const parse = options.parse !== false;
  const stream = createReadStream(file, { highWaterMark: 1 << 20 });
  const decoder = new StringDecoder('utf8');

  let buf = '';
  let pos = 0;
  let state = 'start';
  let key = '';
  let valueStart = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let count = 0;
  let done = false;

  function fail(message) {
    throw new Error(`${file}: ${message} (offset ${pos})`);
  }

  /** Read a JSON string starting at `start`; null when the chunk ends first. */
  function readString(start) {
    let i = start + 1;
    let esc = false;
    while (i < buf.length) {
      const c = buf.charCodeAt(i);
      if (esc) esc = false;
      else if (c === BACKSLASH) esc = true;
      else if (c === QUOTE) {
        const raw = buf.slice(start, i + 1);
        let value;
        try {
          value = JSON.parse(raw);
        } catch {
          value = raw.slice(1, -1);
        }
        return { value, end: i + 1 };
      }
      i++;
    }
    return null;
  }

  function emit(end) {
    const raw = buf.slice(valueStart, end).trim();
    if (!raw) fail(`empty value for key "${key}"`);
    let value;
    if (parse) {
      try {
        value = JSON.parse(raw);
      } catch (err) {
        throw new Error(`${file}: key "${key}" holds invalid JSON (${err.message})`);
      }
    }
    count++;
    onEntry(key, value, raw);
  }

  /** Advance as far as the buffered text allows. */
  function pump() {
    while (pos < buf.length && !done) {
      const c = buf.charCodeAt(pos);

      if (state === 'start') {
        if (c === OPEN_OBJ) {
          state = 'key';
          pos++;
        } else if (WS.has(c)) {
          pos++;
        } else {
          fail('expected a top-level JSON object');
        }
        continue;
      }

      if (state === 'key') {
        if (WS.has(c)) {
          pos++;
          continue;
        }
        if (c === CLOSE_OBJ) {
          pos++;
          done = true;
          continue;
        }
        if (c === QUOTE) {
          const read = readString(pos);
          if (read === null) return;
          key = String(read.value);
          pos = read.end;
          state = 'colon';
          continue;
        }
        fail(`expected a key string or "}"`);
      }

      if (state === 'colon') {
        if (WS.has(c)) {
          pos++;
          continue;
        }
        if (c === COLON) {
          pos++;
          state = 'value';
          continue;
        }
        fail('expected ":"');
      }

      if (state === 'value') {
        if (WS.has(c)) {
          pos++;
          continue;
        }
        valueStart = pos;
        depth = 0;
        inString = false;
        escaped = false;
        state = 'scan';
        continue;
      }

      if (state === 'scan') {
        let i = pos;
        let ended = 0; // 0 = needs more text, 1 = ",", 2 = the enclosing "}"
        while (i < buf.length) {
          const ch = buf.charCodeAt(i);
          if (inString) {
            if (escaped) escaped = false;
            else if (ch === BACKSLASH) escaped = true;
            else if (ch === QUOTE) inString = false;
          } else if (ch === QUOTE) {
            inString = true;
          } else if (ch === OPEN_OBJ || ch === OPEN_ARR) {
            depth++;
          } else if (ch === CLOSE_ARR) {
            depth--;
          } else if (ch === CLOSE_OBJ) {
            if (depth === 0) {
              ended = 2;
              break;
            }
            depth--;
          } else if (ch === COMMA && depth === 0) {
            ended = 1;
            break;
          }
          i++;
        }
        if (ended === 0) {
          pos = i;
          return;
        }
        emit(i);
        pos = i + 1;
        if (ended === 2) {
          done = true;
          state = 'done';
        } else {
          state = 'key';
        }
        continue;
      }

      if (state === 'done') {
        if (WS.has(c)) {
          pos++;
          continue;
        }
        fail('trailing content after the top-level object');
      }

      fail(`bad state "${state}"`);
    }
  }

  for await (const chunk of stream) {
    buf += decoder.write(chunk);
    pump();
    if (state !== 'scan' && pos > COMPACT_AT) {
      buf = buf.slice(pos);
      pos = 0;
    }
  }
  buf += decoder.end();
  pump();

  if (!done) fail('unexpected end of file');

  return count;
}

/** Read a small member that holds one object and return it parsed. */
export async function readJsonObject(file) {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(file, 'utf8');
  return JSON.parse(text);
}
