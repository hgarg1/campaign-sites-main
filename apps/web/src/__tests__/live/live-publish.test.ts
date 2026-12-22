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
import { additionTopics, isPublished, topicMatches, topics, wholeOrg, wholeSite } from '@/lib/live-topics';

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

it('PUSH-12: every topic is published, but the few whose writers do not publish them', () => {
  for (const t of additionTopics('a1', 'w1')) expect(isPublished(t)).toBe(true);
  expect(isPublished(topics.site('w1').build)).toBe(true);
  expect(isPublished(topics.site('w1').all)).toBe(true);
  expect(isPublished(topics.org('o1').team)).toBe(true);
  expect(isPublished(topics.admin.users)).toBe(true);
  expect(isPublished(topics.admin.user('u1'))).toBe(true);
  for (const t of Object.values(topics.me)) expect(isPublished(t)).toBe(true);
  // Written by the logger, the model gateway and live measurements: polled.
  expect(isPublished(topics.admin.logs)).toBe(false);
  expect(isPublished(topics.admin.analytics)).toBe(false);
  expect(isPublished(topics.admin.monitoring)).toBe(false);
  // Not a screen's, and not a topic.
  expect(isPublished(topics.control.accessChanged('u1'))).toBe(false);
  expect(isPublished('Not a topic')).toBe(false);
});

it('PUSH-12: a screen showing a site or an organization hears all of it but what its public writes', () => {
  const site = wholeSite('w1');
  expect(site).toEqual(expect.arrayContaining([topics.site('w1').build, topics.site('w1').releases, topics.site('w1').domains]));
  for (const busy of [topics.site('w1').submissions, topics.site('w1').activity, topics.site('w1').wall]) {
    expect(site.some((t) => topicMatches(t, busy))).toBe(false);
  }
  // A publish of the whole site still reaches it.
  expect(site.every((t) => topicMatches(t, topics.site('w1').all))).toBe(true);
  const org = wholeOrg('o1');
  expect(org).toEqual(expect.arrayContaining([topics.org('o1').team, topics.org('o1').websites, topics.org('o1').billing]));
  expect(org.some((t) => topicMatches(t, topics.org('o1').contributions))).toBe(false);
  expect(org.every(isPublished)).toBe(true);
});

it('PUSH-12: a sign-up (unauthenticated, as often as anyone likes) and the run it starts publish nothing admin-wide', () => {
  const root = path.join(__dirname, '..', '..');
  for (const file of ['app/api/get-started/submit/route.ts', 'lib/intake-processing.ts']) {
    const code = fs
      .readFileSync(path.join(root, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    expect(code).not.toMatch(/topics\.admin\b|['"`]admin:/);
  }
});

it('PUSH-12: a visitor’s wall message or entry is published once, by the forms route, not again by its handler', () => {
  const root = path.join(__dirname, '..', '..');
  const read = (file: string) =>
    fs
      .readFileSync(path.join(root, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
  const route = read('app/api/render/forms/route.ts');
  expect(route).toContain('publishSoon(topics.site(site.id).wall)');
  expect(route).toContain('publishSoon(topics.site(site.id).activity)');
  for (const handler of ['lib/supporter-wall.ts', 'lib/entries.ts']) expect(read(handler)).not.toMatch(/publish(Soon|Tracked)\(/);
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
