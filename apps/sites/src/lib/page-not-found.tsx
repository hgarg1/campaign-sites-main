/**
 * PW-417: a missing page on a live campaign site. The visitor is on the
 * campaign's own address (its subdomain or its domain), so the way back is its
 * home page, and nothing of the platform's is shown: the site is the
 * campaign's, and on a reseller's domain the platform is not even named.
 */
export function PageNotFound() {
  return (
    <main className="notice">
      <title>Page not found</title>
      <h1>Page not found</h1>
      <p className="muted">This page isn’t on the site. It may have moved, or the link may have a typo.</p>
      <p>
        <a className="notice-home" href="/">
          Go to the home page
        </a>
      </p>
    </main>
  );
}
