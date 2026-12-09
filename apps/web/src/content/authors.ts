/**
 * SEO-25: the people who write the guides and blog posts. Each has a short bio
 * page at /authors/<slug>, and their work names them, with a link to it.
 *
 * Only real people go here, under their own name, with their consent, and with
 * a bio that says only what is true of them: an election topic is one search
 * engines hold to a high standard of who is speaking. A guide with no author
 * here stays out of search (content/guides.ts).
 */
export interface Author {
  slug: string;
  name: string;
  /** Their role, as a reader would want to know it: "Campaign manager, eight cycles". */
  role: string;
  /** Two or three sentences on what they have done that bears on what they write. */
  bio: string;
  /** Their own profiles (LinkedIn, a personal site), for the structured data. */
  sameAs?: string[];
}

export const AUTHORS: Author[] = [];

export function findAuthor(slug: string | null | undefined): Author | undefined {
  return slug ? AUTHORS.find((a) => a.slug === slug) : undefined;
}

/** A blog post names its author as text; this finds their bio page when they have one. */
export function authorByName(name: string | null | undefined): Author | undefined {
  const n = name?.trim().toLowerCase();
  return n ? AUTHORS.find((a) => a.name.toLowerCase() === n) : undefined;
}
