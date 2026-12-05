# Draft: pull request to Domain-Connect/Templates

Not opened. It posts publicly from the owner's GitHub account. Before opening: run the community
online editor test on an apex and a subdomain and paste the results links below.

**Title:** Add campaign-sites.com website and website-subdomain templates

**Files:** `campaign-sites.com.website.json`, `campaign-sites.com.website-subdomain.json`

**Body:**

CampaignSites hosts campaign websites on Vercel. These templates point a customer's domain at
their site.

- `website`: group `apex` sets an A record at `@` and a CNAME at `www`; group `verify` sets a
  `_vercel` TXT record, applied only when Vercel asks for an ownership challenge.
- `website-subdomain`: one CNAME at the applied host (`hostRequired: true`), e.g. `vote.example.com`.
- No MX, SPF, DKIM or other mail records are touched.
- `%ip%` and `%target%` are the per-project values Vercel recommends (Vercel no longer has one
  universal record), so they are variables rather than constants.
- Requests are signed (`syncPubKeyDomain: campaign-sites.com`, key `_dcpubkeyv1`); signed URLs
  pass the signature tester at exampleservice.domainconnect.org/sig.

**On `%vercelverify%` as a bare TXT value:** Vercel issues the whole challenge string
(`vc-domain-verify=<domain>,<token>`), so we cannot add a fixed prefix without breaking it. The
record is confined to the `_vercel` host and uses `txtConflictMatchingMode: None`, so it never
replaces other values. If this is not acceptable we will drop the `verify` group.

**Checks:**
- `dc-template-linter -merge-or-fail -tolerate warn`: passes (linter version 131).
- `dc-template-linter -cloudflare`: passes with informational notes only.
- Online editor test, apex: _(link)_
- Online editor test, subdomain: _(link)_
