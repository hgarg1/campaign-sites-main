/**
 * PW-230: stand-in models for showcase runs without generations. They answer
 * each pipeline call the way a careful model would, from the campaign's own
 * facts only, so a run exercises every real stage (the plan, the copy
 * builders, the limits, assembly) and shows what the design system makes of
 * a campaign, at no cost. A live run (SHOWCASE_LIVE=1) uses the real models.
 */
import { MockLanguageModelV4 } from 'ai/test';
import type { CampaignFacts } from '../../src/ingest/facts';

type Obj = Record<string, unknown>;
const usage = { inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 0, text: 0, reasoning: 0 } };

function model(answer: (prompt: string) => unknown, modelId = 'showcase/offline'): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    modelId,
    doGenerate: async (options) => {
      // The prompt as the model sees it: the instructions and the task, quoted data included.
      const prompt = (options.prompt as Array<{ content: unknown }>)
        .map((m) => (typeof m.content === 'string' ? m.content : (m.content as Array<{ text?: string }>).map((p) => p.text ?? '').join('')))
        .join('\n');
      return {
        content: [{ type: 'text', text: JSON.stringify(answer(prompt)) }],
        finishReason: { unified: 'stop', raw: undefined },
        usage,
        warnings: [],
        providerMetadata: { gateway: { cost: '0' } },
      };
    },
  });
}

/** Cuts text to at most `max` characters at a word boundary. */
export function fit(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.5 ? cut.slice(0, at) : cut).replace(/[,;:.\s]+$/, '')}.`.slice(0, max);
}

const sentences = (text: string) => text.match(/[^.!?]+[.!?]+(\s|$)/g)?.map((s) => s.trim()) ?? [text];

/** The limit the task states for a field, e.g. "headline: up to 56 characters". */
function limitIn(prompt: string, field: string, fallback: number): number {
  const m = new RegExp(`${field}: up to (\\d+) characters`).exec(prompt);
  return m ? Number(m[1]) : fallback;
}

/** The art director that keeps the draft's own layout and direction: what an unadventurous model does. */
export function offlineArtDirector(): MockLanguageModelV4 {
  return model(() => ({ direction: null, palette: null, imageTreatment: null, header: null, pages: [], rationale: 'Offline run: the draft layout stands.' }));
}

/** The copywriter: plain copy from the facts, inside every limit the task gives. */
export function offlineWriter(facts: CampaignFacts): MockLanguageModelV4 {
  const who = facts.candidateName?.value ?? null;
  const office = facts.office?.value ?? 'office';
  const district = facts.district?.value ?? null;
  const first = facts.issues[0];
  return model((prompt) => {
    const type = /Section: the (\w+) section/.exec(prompt)?.[1];
    if (type === 'hero') {
      const H = limitIn(prompt, 'headline', 90);
      const S = limitIn(prompt, 'subhead', 220);
      const E = limitIn(prompt, 'eyebrow', 40);
      const lead = facts.bio ? sentences(facts.bio.value)[0] : `${who ?? 'The campaign'} is running for ${office}.`;
      const options = [
        { eyebrow: fit(`${office}${district ? `, ${district}` : ''}`, E), headline: fit(first ? first.title : `${who ?? 'Yes'} for ${office}`, H), emphasis: first ? first.title.split(' ').slice(-1)[0] : null, subhead: fit(lead, S) },
        { eyebrow: fit(office, E), headline: fit(who ? `${who} for ${office}` : `Yes for ${district ?? 'our community'}`, H), emphasis: who ? who.split(' ')[0] : null, subhead: fit(first?.summary ?? lead, S) },
      ];
      return { options, countdownLabel: 'Until election day', pageDescription: fit(`${who ?? 'The campaign'} for ${office}${district ? ` in ${district}` : ''}. ${first?.title ?? ''}`, 150) };
    }
    if (type === 'bio') {
      const parts = facts.bio ? sentences(facts.bio.value) : [`${who} is running for ${office}.`];
      const paragraphs = [parts.slice(0, 2).join(' '), parts.slice(2).join(' ')].filter(Boolean).map((p) => fit(p, 580));
      if (paragraphs.length < 2) paragraphs.push(fit(`${who ?? 'The campaign'} is running for ${office}${district ? ` in ${district}` : ''}.`, 580));
      return { heading: fit(who ? `Meet ${who.split(' ')[0]}` : 'About the campaign', 60), lede: null, paragraphs };
    }
    if (type === 'issues') {
      const n = Number(/exactly (\d+) items/.exec(prompt)?.[1] ?? 3);
      const sum = Number(/summary up to (\d+) characters/.exec(prompt)?.[1] ?? 160);
      const detail = /in depth/.test(prompt);
      return {
        heading: 'Where we stand',
        intro: null,
        items: Array.from({ length: n }, (_, i) => {
          const it = facts.issues[i % Math.max(1, facts.issues.length)];
          return {
            title: fit(it?.title ?? `Priority ${i + 1}`, 48),
            summary: fit(it?.summary ?? 'What the campaign will do.', sum),
            icon: null,
            body: detail ? fit(it?.summary ?? '', 880) : null,
            points: detail ? sentences(it?.summary ?? '').slice(0, 2).map((s) => fit(s, 150)) : null,
          };
        }),
      };
    }
    if (type === 'donate') return { heading: fit(who ? `Stand with ${who.split(' ')[0]}` : 'Chip in for the campaign', limitIn(prompt, 'heading', 56)), body: 'Every gift goes to reaching voters.', ctaLabel: 'Donate' };
    if (type === 'signup') return { heading: 'Join the campaign', body: 'Get updates and ways to help.', submitLabel: 'Sign up' };
    if (type === 'contact') return { heading: 'Get in touch', body: 'Write to the campaign and someone will answer.' };
    if (type === 'faq') {
      const n = Number(/Write (\d+) questions/.exec(prompt)?.[1] ?? 3);
      return {
        heading: 'Questions voters ask',
        items: Array.from({ length: n }, (_, i) => {
          const it = facts.issues[i % Math.max(1, facts.issues.length)];
          return { q: fit(`What is the plan for ${(it?.title ?? 'this').toLowerCase()}?`, 138), a: fit(it?.summary ?? 'The campaign has stated its plan.', 340) };
        }),
      };
    }
    if (type === 'layout') return /cards: exactly \d+/.test(prompt) ? newLayoutAnswer(prompt, facts) : layoutAnswer(prompt, facts);
    return {};
  });
}

/** Template texts in a layout: numbered lines "n. path: [hint]". Plain text of about the hint's length. */
function layoutAnswer(prompt: string, facts: CampaignFacts): Obj {
  const lines = [...prompt.matchAll(/^(\d+)\. ([^:]+): (.*)$/gm)];
  const issues = facts.issues;
  return {
    texts: lines.map((m, i) => {
      const path = m[2];
      const it = issues[i % Math.max(1, issues.length)];
      if (/heading|title/.test(path)) return fit(it?.title ?? 'Get involved', 60);
      if (/eyebrow/.test(path)) return `Step ${i + 1}`;
      return fit(it?.summary ?? 'How the campaign will do it.', 200);
    }),
  };
}

/** PW-231: a layout the plan chose: "card n: ..." lines, one per card, each saying what it holds and its limits. */
function newLayoutAnswer(prompt: string, facts: CampaignFacts): Obj {
  const who = facts.candidateName?.value ?? 'The candidate';
  const bio = facts.bio ? sentences(facts.bio.value) : [];
  const cardLines = [...prompt.matchAll(/^card (\d+): (.*)$/gm)].map((m) => m[2]);
  const cap = (line: string, field: string, fallback: number) => Number(new RegExp(`${field}: up to (\\d+) characters`).exec(line)?.[1] ?? fallback);
  const story = cardLines.some((l) => /story/.test(l));
  return {
    eyebrow: story ? 'The story' : /plan/.test(prompt) ? 'The plan' : null,
    heading: story ? fit(`Meet ${who.split(' ')[0]}`, 60) : /photos/.test(prompt) ? 'The people behind it' : 'What we will do',
    intro: null,
    cards: cardLines.map((line, i) => {
      const H = cap(line, 'heading', 48);
      const B = cap(line, 'body', 140);
      const issue = facts.issues.find((it) => line.includes(`"${it.title}"`)) ?? facts.issues[i % Math.max(1, facts.issues.length)];
      if (/story/.test(line)) {
        const part = Number(/part (\d+)/.exec(line)?.[1] ?? i + 1);
        const text = bio[part - 1] ?? bio[bio.length - 1] ?? `${who} is running.`;
        return { eyebrow: null, heading: fit(text.split(/[,;]/)[0], H), body: fit(text, B), icon: null };
      }
      if (/a call to/.test(line)) return { eyebrow: null, heading: /give/.test(line) ? fit(`Stand with ${who.split(' ')[0]}`, H) : 'Join the team', body: null, icon: null };
      if (/who this campaign is for/.test(line)) return { eyebrow: null, heading: fit(`Neighbors for ${who.split(' ')[0]}`, H), body: null, icon: null };
      return { eyebrow: null, heading: fit(issue?.title ?? `Priority ${i + 1}`, H), body: fit(issue?.summary ?? 'What the campaign will do.', B), icon: null };
    }),
  };
}

/** The critic that changes nothing: an offline run measures what code alone does. */
export function offlineCritic(): MockLanguageModelV4 {
  return model(() => ({ score: 6, problems: [], changes: [], palette: null, imageTreatment: null, header: null }));
}

/** Answers the art director, the writer and the critic get in an offline run, per task. */
export function offlineModels(facts: CampaignFacts) {
  return { art_direction: offlineArtDirector(), design_critic: offlineCritic(), generate: offlineWriter(facts) };
}

export type { Obj };
