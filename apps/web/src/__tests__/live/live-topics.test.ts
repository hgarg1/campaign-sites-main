/**
 * PUSH-2: one vocabulary of change topics. The builders give the names the web has always used;
 * and no topic is written by hand anywhere else, so a published name can't drift from a listened one.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { asOwnTopic, isTopic, topicMatches, topics } from '@/lib/live-topics';

const SRC = join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') out.push(...sourceFiles(p));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/**
 * The text of each call that names topics (`announceChange`, and the server's `publishSoon`,
 * `publishChange`), each `topics:` value and each JSX `topics={…}` prop.
 */
function topicExpressions(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\b(?:announceChange|publishSoon|publishChange)\(|\btopics: |\btopics=\{/g)) {
    if (src.slice(Math.max(0, m.index! - 9), m.index).endsWith('function ')) continue;
    const isCall = m[0].endsWith('(') || m[0].endsWith('{');
    let depth = isCall ? 1 : 0;
    let i = m.index! + m[0].length;
    const start = i;
    for (; i < src.length; i++) {
      const c = src[i];
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) {
        if (depth === 0) break;
        depth--;
        if (isCall && depth === 0) break;
      } else if (!isCall && depth === 0 && (c === ',' || c === '\n')) break;
    }
    out.push(src.slice(start, i));
  }
  return out;
}

/** A string that starts like a topic: `'org:…'`, `'admin:…'`, `` `site:${…}` `` and so on. */
const TOPIC_LITERAL = /['"`](org|site|addition|user|admin|control|notifications|profile|devices)\b[:'"`$]/;
const HAND_WRITTEN = /`(org|site|addition|user):\$\{|`admin:user:\$\{|'admin:[a-z-]+'/;

describe('topic names (PUSH-2)', () => {
  it('builds the names the web has always used', () => {
    expect(topics.org('o1').all).toBe('org:o1');
    expect(topics.org('o1').team).toBe('org:o1:team');
    expect(topics.site('w1').build).toBe('site:w1:build');
    expect(topics.site('w1').showcase).toBe('site:w1:showcase');
    expect(topics.site('w1').submissions).toBe('site:w1:submissions');
    expect(topics.addition('a1')).toBe('addition:a1');
    expect(topics.admin.masterTenants).toBe('admin:master-tenants');
    expect(topics.admin.user('u1')).toBe('admin:user:u1');
    expect(topics.me.notifications).toBe('notifications');
    expect(topics.user('u1').notifications).toBe('user:u1:notifications');
  });

  it('gives a person their own topics under their own names, and nobody else’s', () => {
    expect(asOwnTopic('user:u1:notifications', 'u1')).toBe('notifications');
    expect(asOwnTopic('user:u1:profile', 'u1')).toBe('profile');
    expect(asOwnTopic('user:u2:notifications', 'u1')).toBeNull();
    expect(asOwnTopic('user:u10:notifications', 'u1')).toBeNull();
    expect(asOwnTopic('user:u1:secrets', 'u1')).toBeNull();
    expect(asOwnTopic('org:o1', 'u1')).toBeNull();
  });

  it('knows a topic by its shape', () => {
    for (const t of ['org:o1', 'org:o1:team', 'admin:master-tenants', 'notifications', 'user:cm1a2b3c:notifications', topics.site('cmx_9-a').build]) expect(isTopic(t)).toBe(true);
    for (const t of ['', 'Org:1', 'org:', 'org::team', 'org:o 1', 'org:o1/team', ':org', 'org:1:team\n', 'x'.repeat(201), 42, null]) expect(isTopic(t)).toBe(false);
  });

  it('matches a whole and its parts, not a neighbour', () => {
    expect(topicMatches('org:1', 'org:1:team')).toBe(true);
    expect(topicMatches('org:1:team', 'org:1')).toBe(true);
    expect(topicMatches('org:1:team', 'org:1:billing')).toBe(false);
    expect(topicMatches('org:1', 'org:10')).toBe(false);
  });

  it('no topic is written by hand outside lib/live-topics', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).split(sep).join('/');
      if (rel === 'lib/live-topics.ts' || rel === 'lib/live/index.ts') continue;
      const src = readFileSync(file, 'utf8');
      for (const expr of topicExpressions(src)) if (TOPIC_LITERAL.test(expr.replace(/\/\/.*$/gm, ''))) offenders.push(`${rel}: ${expr.trim().slice(0, 80)}`);
      if (/from '@\/lib\/live([/-][a-z]+)?'/.test(src)) {
        const hit = src.match(HAND_WRITTEN);
        if (hit) offenders.push(`${rel}: ${hit[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the guard reads server publishes and JSX props too', () => {
    const seen = (src: string) => topicExpressions(src).some((e) => TOPIC_LITERAL.test(e));
    expect(seen("publishSoon('admin:users');")).toBe(true);
    expect(seen("<Panel topics={['admin:email']} />")).toBe(true);
    expect(seen('publishSoon(topics.admin.users);')).toBe(false);
    expect(seen("publishSoon(...(d.status === 'APPROVED' ? [topics.admin.websites] : []));")).toBe(false);
    expect(seen("announceChange('notifications');")).toBe(true);
  });
});

