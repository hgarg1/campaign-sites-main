# Runbook: taking down an abusive campaign site (SEO-47)

Use this when a site impersonates a candidate, phishes, hosts malware, or is otherwise
not a real campaign. A single bad site can get the whole platform domain flagged by
Google Safe Browsing or a manual action, which hurts every other campaign on it. So act
fast. Each step changes what search engines and browsers see, and SEO-42 makes sure
they see the right status.

## How a report reaches us

- **The site monitor** runs every 15 minutes. Once a day it asks Google Web Risk about
  every live address, which needs `WEB_RISK_API_KEY` on the web project. If Google lists
  the site for malware, phishing or unwanted software, the monitor opens an incident, and
  the org's admins and the platform admins are notified.
- **Search Console** for the platform domain (a Domain property) emails security issues
  and manual actions to its owners.
- **A complaint** to support, or a `SITE_IDENTITY_REVIEW` notification for a new site
  whose candidate cannot be confirmed.

## 1. Stop it ranking while you look (minutes)

Admin portal → Websites → the site → **Candidate confirmed** → *Withdraw confirmation*.
Give the reason, for example "report #123 under review". The site stays up for visitors,
but every page becomes `noindex` at once (the renderer's cache is purged) and its sitemap
goes. Nothing is deleted.

## 2. Take it offline (suspend)

Suspend the organization: Admin portal → Organizations → the org → *Suspend*. The
suspension cascades to its sites (mode `SUSPENDED`). From the proxy's next state lookup,
which is cached for at most a minute:

- for the first **14 days**, every page answers **503** with `Retry-After`. Search
  engines keep the URLs and come back, so a mistake can be undone without losing
  rankings;
- after 14 days it answers **404**, and the URLs drop out of the index.

`robots.txt` lets crawlers in, so they see these statuses.

## 3. Remove it for good (delete)

When the site is confirmed abusive, delete it: Tenant portal → the site → *Delete*, or
the `DELETE /api/tenant/:org/websites/:id` endpoint as a platform admin. SEO-43 then
unpublishes it and writes a tombstone for its slug and each of its hosts, so every
address answers **410 Gone**, and the slug cannot be claimed again for a year. It also
purges the renderer and detaches the custom domains.

## 4. Clean up with Google

- Search Console → Removals → *New request* for each URL prefix, to hide it at once.
  This lasts about six months, after which the 410s have done the job.
- If Safe Browsing flagged the platform domain, fix the issue and then *Request review*
  under Security issues. Name the site removed and the steps above.
- Record what happened, and the evidence, in the audit log justification.

## Undoing a mistake

- Withdrawn confirmation: confirm it again (step 1 in reverse).
- Suspension: lift it. A site back within 14 days keeps its rankings.
- Deletion: cannot be undone from the UI. The tombstone can be removed from
  `site_tombstones`, but the site has to be rebuilt.
