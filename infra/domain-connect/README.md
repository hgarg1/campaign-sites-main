# Domain Connect (PW-311)

Templates for the Domain-Connect/Templates repo, the public signing key, and how to check and rotate
them. Design: [`docs/CUSTOM_DOMAINS_DESIGN.md`](../../docs/CUSTOM_DOMAINS_DESIGN.md) §3–4.

| File | What |
|---|---|
| `campaign-sites.com.website.json` | Apex (A at `@`, CNAME at `www`) and the optional `_vercel` TXT `verify` group |
| `campaign-sites.com.website-subdomain.json` | One CNAME at the applied `host` (`hostRequired`) |
| `_dcpubkeyv1.txt` | TXT values published at `_dcpubkeyv1.campaign-sites.com` (public key, one record per line) |
| Upstream | [Domain-Connect/Templates#3706](https://github.com/Domain-Connect/Templates/pull/3706) (fork `hgarg1/Templates`, branch `campaign-sites-com`). Any template change: bump `version`, rerun the editor tests, open a new PR. |

Signing lives in `apps/web/src/lib/domain-connect.ts` (tests: `src/__tests__/provisioning/domain-connect.test.ts`).
The private key is `DOMAIN_CONNECT_PRIVATE_KEY` (base64 of a PKCS#8 PEM): a Secret on the `web`
project (production, preview) and in the gitignored `apps/web/.env.local`. Never commit it.

## Lint (throwaway local container, not GitHub CI)

The local Windows App Control policy blocks unsigned third-party binaries, so run the linter in Linux:

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/infra/domain-connect:/templates:ro" golang:1.27 bash -c '
  go install github.com/Domain-Connect/dc-template-linter@v0.0.0-20260921163445-6e8ca43761a9
  for f in /templates/*.json; do
    dc-template-linter -merge-or-fail -tolerate warn "$f" &&
    dc-template-linter -cloudflare -tolerate warn "$f" || exit 1
  done'
```

Every template change bumps `version`.

## Rotate the key

1. Generate a new RSA 2048 key; derive its TXT values the same way (`p=N,a=RS256,t=x509,d=…`, 200
   characters of base64 SPKI per record).
2. Publish them at `_dcpubkeyv2.campaign-sites.com` in Cloudflare, alongside v1. No template change:
   `syncPubKeyDomain` stays `campaign-sites.com`.
3. Set the new `DOMAIN_CONNECT_PRIVATE_KEY`, change `CURRENT_KEY_ID` to `_dcpubkeyv2`, deploy `web`.
4. After providers' caches have expired (wait at least a week), delete the `_dcpubkeyv1` records.

If the private key leaks: do steps 1–3 at once and delete v1 immediately.
