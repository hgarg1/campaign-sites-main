/**
 * @jest-environment node
 *
 * PUSH-5: an addition changing is heard by its page, its website's list and the platform queue,
 * from every place an addition is written, without ever failing or slowing the write.
 */
import fs from 'fs';
import path from 'path';

const waitUntil = jest.fn();
jest.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => waitUntil(p) }));
const findUnique = jest.fn();
jest.mock('@/lib/database', () => ({ prisma: { additionRequest: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }));

import { COALESCE_MS, memoryTransport, setLiveTransportForTests } from '@/lib/live-bus';
import { additionChanged, publishSoon } from '@/lib/live-publish';
import { additionTopics, isPublished, topics } from '@/lib/live-topics';

const settle = () => new Promise((r) => setTimeout(r, COALESCE_MS + 50));
const heard = (bus: { sent: string[] }) => bus.sent.flatMap((m) => (JSON.parse(m) as { topics: string[] }).topics);

beforeEach(() => {
  waitUntil.mockReset();
  findUnique.mockReset();
});
afterEach(() => setLiveTransportForTests(undefined));

it('an addition is heard on its own page, its website, and the platform queue', async () => {
  const bus = memoryTransport();
  setLiveTransportForTests(bus);
  additionChanged('a1', 'w1');
  await settle();
  expect(heard(bus).sort()).toEqual(['addition:a1', 'admin:additions', 'admin:jobs', 'site:w1:additions', 'site:w1:build', 'site:w1:releases']);
  expect(waitUntil).toHaveBeenCalledTimes(1);
  expect(findUnique).not.toHaveBeenCalled();
});

it('without its website at hand, it looks it up; gone, the page and the queue still hear', async () => {
  const bus = memoryTransport();
  setLiveTransportForTests(bus);
  findUnique.mockResolvedValueOnce({ websiteId: 'w2' });
  additionChanged('a2');
  await settle();
  expect(heard(bus)).toContain('site:w2:additions');
  findUnique.mockRejectedValueOnce(new Error('db down'));
  additionChanged('a3');
  await settle();
  expect(heard(bus)).toEqual(expect.arrayContaining(['addition:a3', 'admin:additions']));
});

it('returns at once and never throws: no bus, a bus that fails, or outside a request', async () => {
  setLiveTransportForTests(null);
  expect(() => additionChanged('a1', 'w1')).not.toThrow();
  setLiveTransportForTests({ publish: () => Promise.reject(new Error('ECONNREFUSED')), subscribe: async () => undefined });
  waitUntil.mockImplementation(() => {
    throw new Error('no request context');
  });
  expect(() => publishSoon(topics.addition('a1'))).not.toThrow();
  expect(() => additionChanged('a1', 'w1')).not.toThrow();
  await settle();
});

it('the topics it publishes are the ones a page may relax its poll for', () => {
  for (const t of additionTopics('a1', 'w1')) expect(isPublished(t)).toBe(true);
  expect(isPublished(topics.site('w1').build)).toBe(true);
  expect(isPublished(topics.org('o1').team)).toBe(false);
});

it('every file that writes an addition publishes the change', () => {
  const root = path.join(__dirname, '..', '..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== '__tests__' && e.name !== 'node_modules') walk(p);
      } else if (/\.tsx?$/.test(e.name)) files.push(p);
    }
  };
  walk(root);
  // Split over lines too (`prisma.additionRequest\n  .updateMany(`).
  const writes = /additionRequest\s*\.\s*(update|updateMany|create|createMany|delete|deleteMany|upsert)\s*\(/;
  const writers = files.filter((f) => writes.test(fs.readFileSync(f, 'utf8')));
  expect(writers.length).toBeGreaterThan(5);
  const silent = writers.filter((f) => !/additionChanged\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f).replace(/\\/g, '/'));
  expect(silent).toEqual([]);
});
