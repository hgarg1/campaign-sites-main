import type { Metadata } from 'next';
import { InviteClient } from './invite-client';

// The token is in the URL: keep it out of search engines and other sites' Referer headers.
export const metadata: Metadata = {
  title: 'Join your team | Campaign Sites',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function InvitePage({ params }: { params: { token: string } }) {
  return <InviteClient token={params.token} />;
}
