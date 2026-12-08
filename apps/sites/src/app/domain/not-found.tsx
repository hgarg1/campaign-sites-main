/**
 * PW-417: a custom domain with no live site (still being connected, or taken
 * down). The domain may belong to a reseller's customer, so the platform is not
 * named or sold here; that page is only for the platform's own subdomains.
 */
export default function NoSiteOnDomain() {
  return (
    <main className="notice">
      <title>No site here</title>
      <h1>No site here yet</h1>
      <p className="muted">
        This address isn’t showing a site right now. If you’re looking for a campaign, check the address or ask the
        campaign for its link.
      </p>
    </main>
  );
}
