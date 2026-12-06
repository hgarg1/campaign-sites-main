// @vitest-environment jsdom
/**
 * PW-216: videos are click-to-load. A page shows the campaign's poster and
 * links to the video on its host; nothing loads from the host until a visitor
 * presses play, which opens the host's privacy-enhanced player in a dialog.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { siteSpec, VIDEO_EMBED_ORIGINS, type Section } from '@campaignsites/site-spec';
import { pageHasVideo, PLAYER_PATH, PLAYER_SCRIPT, PLAYER_SRC, SectionView, SiteRoot } from '../src';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

const samples = sampleSections('DEMOCRAT');
const spec = siteSpec.parse(sampleSite('DEMOCRAT', [samples['hero.statement']]));
const html = (section: Section) =>
  renderToStaticMarkup(
    <SiteRoot spec={spec} inlineTheme={false} context={{ today: SAMPLE.today }}>
      <SectionView section={section} />
    </SiteRoot>,
  );

describe('video sections: the served markup', () => {
  it.each(['video.featured', 'video.gallery'])('%s links to each video, loads nothing from its host and has no script', (key) => {
    const out = html(samples[key]);
    expect(out).not.toMatch(/<iframe|<script|\ssrc="https:\/\/(?!secure)/);
    expect(out).toContain('href="https://www.youtube.com/watch?v=sample00001"');
    expect(out).toContain('data-cs-player="https://www.youtube-nocookie.com/embed/sample00001?autoplay=1&amp;rel=0"');
    expect(out).toContain('plays a YouTube video');
    if (key === 'video.gallery') expect(out).toContain('data-cs-player="https://player.vimeo.com/video/sample00003?autoplay=1&amp;dnt=1"');
  });

  it('only pages with a video section need the player, at a URL that changes with it', () => {
    expect(pageHasVideo({ sections: [samples['video.featured']] })).toBe(true);
    expect(pageHasVideo({ sections: [samples['hero.statement']] })).toBe(false);
    expect(PLAYER_SRC).toMatch(new RegExp(`^${PLAYER_PATH.replace('.', '\\.')}\\?v=[0-9a-z]+$`));
  });
});

describe('the player script', () => {
  beforeAll(() => {
    // jsdom has <dialog> without the modal API.
    const proto = HTMLDialogElement.prototype as HTMLDialogElement & { showModal: () => void; close: () => void };
    proto.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    proto.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
    window.eval(PLAYER_SCRIPT);
    window.eval(PLAYER_SCRIPT); // twice on a page: still one listener
  });
  beforeEach(() => {
    document.body.innerHTML = html(samples['video.gallery']);
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const tiles = () => [...document.querySelectorAll<HTMLAnchorElement>('a.cs-video-tile')];
  /** Clicks, and reports whether the player took the click; a click it left alone is stopped there (jsdom cannot navigate). */
  const press = (el: Element, init: MouseEventInit = {}) => {
    const seen = { defaultPrevented: false };
    window.addEventListener(
      'click',
      (e) => {
        seen.defaultPrevented = e.defaultPrevented;
        e.preventDefault();
      },
      { once: true },
    );
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
    return seen;
  };

  it('opens the pressed video’s privacy-enhanced player, titled, in a dialog', () => {
    // A click on the poster image inside the link.
    const event = press(tiles()[1].querySelector('img, .cs-media') ?? tiles()[1]);
    expect(event.defaultPrevented).toBe(true);
    const dialogs = document.querySelectorAll('dialog.cs-player');
    expect(dialogs).toHaveLength(1);
    const frame = dialogs[0].querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/sample00002?autoplay=1&rel=0');
    expect(frame.title).toBe('Town hall highlights (YouTube video)');
    expect(dialogs[0].getAttribute('aria-label')).toBe('Town hall highlights (YouTube video)');
    expect(dialogs[0].hasAttribute('open')).toBe(true);
  });

  it('uses Vimeo’s player with do-not-track', () => {
    press(tiles()[2]);
    expect(document.querySelector('dialog iframe')!.getAttribute('src')).toBe('https://player.vimeo.com/video/sample00003?autoplay=1&dnt=1');
  });

  it('closes from its button, removes the player and returns focus to the video', () => {
    press(tiles()[0]);
    const close = document.querySelector<HTMLButtonElement>('.cs-player__close')!;
    expect(close.getAttribute('aria-label')).toBe('Close video');
    close.click();
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(tiles()[0]);
  });

  it('leaves a click that asks for a new tab to the link', () => {
    const event = press(tiles()[0], { ctrlKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('frames nothing outside the allow-listed players', () => {
    const rogue = tiles()[0];
    rogue.dataset.csPlayer = 'https://evil.example/embed/x';
    expect(press(rogue).defaultPrevented).toBe(false);
    rogue.dataset.csPlayer = 'https://www.youtube-nocookie.com.evil.example/embed/x';
    expect(press(rogue).defaultPrevented).toBe(false);
    expect(document.querySelector('dialog')).toBeNull();
    for (const t of tiles().slice(1)) press(t);
    for (const f of document.querySelectorAll('iframe')) expect(VIDEO_EMBED_ORIGINS).toContain(new URL(f.src).origin);
  });
});
