import { VIDEO_EMBED_ORIGINS, type Page } from '@campaignsites/site-spec';

/**
 * PW-216: the click-to-load video player.
 *
 * Video tiles are plain links to the video on its host, showing the campaign's
 * own poster, so a page with videos makes no request to YouTube or Vimeo until
 * a visitor presses play. The link names the host's privacy-enhanced player in
 * `data-cs-player`. This script, served by the renderer as PLAYER_PATH on the
 * pages that have a video section, opens that player on a plain click, in a
 * modal dialog appended to <body>, outside the page's markup.
 *
 * Section markup stays script-free: release verification allows no scripts in
 * it. The editor preview runs no scripts, so it never loads a player. Without
 * JavaScript, and for a click that asks for a new tab, the link opens the video
 * on its host. The script refuses any player outside VIDEO_EMBED_ORIGINS,
 * the same origins the renderer allows in `frame-src`.
 */
export const PLAYER_PATH = '/cs-player.js';

const origins = VIDEO_EMBED_ORIGINS.map((o) => o.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|');

export const PLAYER_SCRIPT = `(() => {
  if (window.csPlayer) return;
  window.csPlayer = true;
  const allowed = /^(?:${origins})\\//;
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = e.target instanceof Element ? e.target.closest('a[data-cs-player]') : null;
    if (!link || !allowed.test(link.dataset.csPlayer || '')) return;
    e.preventDefault();
    const title = link.dataset.csTitle || 'Video';
    const dialog = document.createElement('dialog');
    dialog.className = 'cs-player';
    dialog.setAttribute('aria-label', title);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'cs-player__close';
    close.setAttribute('aria-label', 'Close video');
    close.textContent = '\\u00d7';
    close.addEventListener('click', () => dialog.close());
    const frame = document.createElement('div');
    frame.className = 'cs-player__frame';
    const iframe = document.createElement('iframe');
    iframe.title = title;
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.src = link.dataset.csPlayer;
    frame.append(iframe);
    dialog.append(close, frame);
    dialog.addEventListener('click', (ev) => { if (ev.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => { dialog.remove(); link.focus(); });
    document.body.append(dialog);
    dialog.showModal();
  });
})();
`;

/** A short content hash, so the script's URL changes when it does and can be cached for long. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

export const PLAYER_SRC = `${PLAYER_PATH}?v=${hash(PLAYER_SCRIPT)}`;

/** Whether a page needs the player: it has a video section. */
export const pageHasVideo = (page: Pick<Page, 'sections'>): boolean => page.sections.some((s) => s.type === 'video');
