/**
 * @jest-environment node
 *
 * PUSH-6: every mutating route handler publishes what it changed (`publishSoon`, or a library
 * function that does, such as `additionChanged`), or says why it needn't, in a `// live:` comment
 * inside the handler: `// live: published by <function>` or `// live: exempt — <reason>`.
 *
 * Checked per handler: each exported POST, PUT, PATCH and DELETE, up to the next export.
 */
import fs from 'fs';
import path from 'path';

const API = path.join(__dirname, '..', '..', 'app', 'api');
const MUTATING = /^export\s+(?:async\s+)?(?:function\s+|const\s+)(POST|PUT|PATCH|DELETE)\b/gm;
const PUBLISHES = /\b(publishSoon|publishTracked|additionChanged|publishChange|endSession|accessChangedSoon|roleHoldersAccessChanged)\(/;
const NOTE = /\/\/ live: (published by (\w+)|exempt — \S)/;
const SRC = path.join(__dirname, '..', '..');

/** Code without its comments and string contents, so a call named in either doesn't count. */
const code = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : sourceFiles(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** Whether `name` is defined (function, const, method) in a file that itself publishes. */
const publishers = new Map<string, boolean>();
function definedInPublisher(name: string): boolean {
  if (publishers.has(name)) return publishers.get(name)!;
  const def = new RegExp(`(function\\s+${name}\\b|\\b${name}\\s*[:=]\\s*(async\\b|\\()|^\\s*(async\\s+)?${name}\\s*\\()`, 'm');
  const found = sourceFiles(SRC).some((f) => {
    const text = fs.readFileSync(f, 'utf8');
    return def.test(text) && PUBLISHES.test(code(text));
  });
  publishers.set(name, found);
  return found;
}

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return routeFiles(p);
    return /^route\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** Each mutating handler's text: from its export to the next top-level export (or the end). */
function handlers(source: string): { method: string; body: string }[] {
  const starts = [...source.matchAll(/^export\s/gm)].map((m) => m.index ?? 0);
  return [...source.matchAll(MUTATING)].map((m) => {
    const at = m.index ?? 0;
    const next = starts.find((s) => s > at) ?? source.length;
    return { method: m[1], body: source.slice(at, next) };
  });
}

/** A handler re-exported from another (`export const PUT = PATCH`) speaks through that one. */
const aliasOf = (body: string) => /^export\s+const\s+\w+\s*=\s*(POST|PUT|PATCH|DELETE)\s*;/.exec(body)?.[1];

describe('PUSH-6: mutating routes publish what they change', () => {
  const files = routeFiles(API);

  it('finds the routes', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('every POST, PUT, PATCH and DELETE publishes, or says why it needn’t', () => {
    const silent: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      const all = handlers(source);
      for (const h of all) {
        const alias = aliasOf(h.body);
        const body = alias ? all.find((o) => o.method === alias)?.body ?? h.body : h.body;
        if (!PUBLISHES.test(code(body)) && !NOTE.test(body)) silent.push(`${path.relative(API, file).replace(/\\/g, '/')} ${h.method}`);
      }
    }
    expect(silent).toEqual([]);
  });

  it('a reason is given for each exemption', () => {
    const bare: string[] = [];
    for (const file of files) {
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (/\/\/ live: exempt/.test(line) && !/\/\/ live: exempt — .{8,}/.test(line)) bare.push(path.relative(API, file));
      }
    }
    expect(bare).toEqual([]);
  });

  it('each \u201cpublished by X\u201d names a function that exists and publishes', () => {
    const wrong: string[] = [];
    for (const file of files) {
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/\/\/ live: published by (\w+)/g)) {
        if (!definedInPublisher(m[1])) wrong.push(`${path.relative(API, file).replace(/\\/g, '/')}: ${m[1]}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('a publish named only in a comment or a string does not count', () => {
    expect(PUBLISHES.test(code("// publishSoon(topics.admin.users)\nconst x = 'publishSoon(';"))).toBe(false);
    expect(PUBLISHES.test(code('publishSoon(topics.admin.users);'))).toBe(true);
  });
});

