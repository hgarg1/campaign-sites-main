/**
 * PW-216: the video hosts a campaign site may embed, and how.
 *
 * A video section names a provider from this list and an id (the schema allows
 * nothing else), so these players are the only pages a site ever frames. Each
 * embed uses the host's privacy-enhanced player, and loads only when the
 * visitor presses play: until then the site shows the campaign's own poster
 * and makes no request to the host.
 */
export const VIDEO_PROVIDERS = ['youtube', 'vimeo'] as const;
export type VideoProvider = (typeof VIDEO_PROVIDERS)[number];

interface VideoHost {
  name: string;
  /** The origin the player is framed from: the only one sites allow in `frame-src`. */
  embedOrigin: string;
  watch: (id: string) => string;
  /** The privacy-enhanced player, starting to play (the visitor just pressed play). */
  embed: (id: string) => string;
}

export const VIDEO_HOSTS: Record<VideoProvider, VideoHost> = {
  youtube: {
    name: 'YouTube',
    embedOrigin: 'https://www.youtube-nocookie.com',
    watch: (id) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`,
    embed: (id) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`,
  },
  vimeo: {
    name: 'Vimeo',
    embedOrigin: 'https://player.vimeo.com',
    watch: (id) => `https://vimeo.com/${encodeURIComponent(id)}`,
    embed: (id) => `https://player.vimeo.com/video/${encodeURIComponent(id)}?autoplay=1&dnt=1`,
  },
};

export const VIDEO_EMBED_ORIGINS: readonly string[] = VIDEO_PROVIDERS.map((p) => VIDEO_HOSTS[p].embedOrigin);

export const videoWatchUrl = (v: { provider: VideoProvider; videoId: string }) => VIDEO_HOSTS[v.provider].watch(v.videoId);
export const videoEmbedUrl = (v: { provider: VideoProvider; videoId: string }) => VIDEO_HOSTS[v.provider].embed(v.videoId);
