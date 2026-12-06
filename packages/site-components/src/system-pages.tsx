import { Section, SectionHead } from './primitives';

/**
 * PW-116: where a form lands after it is sent (forms work without
 * JavaScript, so the renderer answers with a redirect). A site that defines
 * its own page at the same slug replaces these. Not indexed.
 */

export const SYSTEM_PAGES = {
  thanks: {
    title: 'Thank you',
    heading: 'Thank you',
    body: 'We got your form. The campaign will be in touch in the ways you agreed to.',
  },
  // PW-219: supporter-wall messages are published only after review.
  'message-received': {
    title: 'Message received',
    heading: 'Thank you for your message',
    body: 'The campaign reads every message before it goes on the site, so yours may take a little while to appear.',
  },
  'form-problem': {
    title: 'Form not sent',
    heading: 'We couldn’t send that form',
    body: 'Go back, check that each field is filled in correctly, and try again. If you just sent several forms, wait a few minutes first.',
  },
} as const;
export type SystemPageKind = keyof typeof SYSTEM_PAGES;

export function isSystemPageKind(slug: string): slug is SystemPageKind {
  return Object.prototype.hasOwnProperty.call(SYSTEM_PAGES, slug);
}

export function SystemContent({ kind }: { kind: SystemPageKind }) {
  const p = SYSTEM_PAGES[kind];
  return (
    <Section type="system" variant={kind}>
      <SectionHead as="h1" heading={p.heading} />
      <div className="cs-prose">
        <p>{p.body}</p>
        <p>
          <a href="/">Back to the home page</a>
        </p>
      </div>
    </Section>
  );
}
