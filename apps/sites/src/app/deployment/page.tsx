import type { Metadata } from 'next';

/** Shown on *.vercel.app and localhost, where the host names no site. Never in production DNS. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function DeploymentIndex() {
  return (
    <main className="notice">
      <h1>Campaign sites renderer</h1>
      <p>
        This deployment serves sites by host name, such as <code>jordan-avery.campaign-sites.harshit-garg.com</code>.
      </p>
      <p className="muted">
        On a preview deployment, add <code>?__site=&lt;slug&gt;</code> to pick a site. It is kept in a cookie
        until you pass <code>?__site=</code> with no value. Production ignores this.
      </p>
    </main>
  );
}
