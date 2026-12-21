/**
 * @jest-environment node
 *
 * MOB-5: the web domain vouches for the mobile app, so the app can use its
 * passkeys. Both files are 404s until configured, malformed settings are never
 * served, and Android's certificate-hash origin is derived from the same
 * fingerprints the domain publishes.
 */
import {
  androidPasskeyOrigins,
  appleAppSiteAssociation,
  assetLinks,
} from '@/lib/mobile-app-links';
import { GET as aasa } from '@/app/.well-known/apple-app-site-association/route';
import { GET as assetlinks } from '@/app/.well-known/assetlinks.json/route';

// Bytes 0x00..0x1f, and their base64url.
const FINGERPRINT = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase()).join(':');
const FINGERPRINT_B64URL = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

const KEYS = [
  'MOBILE_IOS_APP_IDS',
  'MOBILE_IOS_LINK_PATHS',
  'MOBILE_ANDROID_PACKAGE',
  'MOBILE_ANDROID_CERT_SHA256',
  'MOBILE_ANDROID_DEV_PACKAGE',
  'MOBILE_ANDROID_DEV_CERT_SHA256',
];
// Bytes 0xff..0xe0: the dev edition's own key.
const DEV_FINGERPRINT = Array.from({ length: 32 }, (_, i) => (255 - i).toString(16).toUpperCase()).join(':');
afterEach(() => KEYS.forEach((key) => delete process.env[key]));

describe('apple-app-site-association', () => {
  it('is a 404 until an iOS app is configured', async () => {
    expect((await aasa()).status).toBe(404);
    process.env.MOBILE_IOS_APP_IDS = 'not-an-app-id';
    expect((await aasa()).status).toBe(404);
  });

  it('lets the configured apps use the domain’s passkeys, and opens no links unless paths are set', async () => {
    process.env.MOBILE_IOS_APP_IDS = 'ABCDE12345.com.campaignsites.app, junk';
    const res = await aasa();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({
      webcredentials: { apps: ['ABCDE12345.com.campaignsites.app'] },
      applinks: { details: [] },
    });
  });

  it('lists the paths that open in the app, dropping malformed ones', () => {
    const doc = appleAppSiteAssociation({
      MOBILE_IOS_APP_IDS: 'ABCDE12345.com.campaignsites.app',
      MOBILE_IOS_LINK_PATHS: '/tenant/*, javascript:alert(1), /invites/*',
    });
    expect(doc?.applinks.details).toEqual([
      { appIDs: ['ABCDE12345.com.campaignsites.app'], components: [{ '/': '/tenant/*' }, { '/': '/invites/*' }] },
    ]);
  });
});

describe('assetlinks.json', () => {
  it('is a 404 until both the package and a fingerprint are configured', async () => {
    expect((await assetlinks()).status).toBe(404);
    process.env.MOBILE_ANDROID_PACKAGE = 'com.campaignsites.app';
    expect((await assetlinks()).status).toBe(404);
    process.env.MOBILE_ANDROID_CERT_SHA256 = 'AB:CD';
    expect((await assetlinks()).status).toBe(404);
  });

  it('vouches for the app for links and passkeys', async () => {
    process.env.MOBILE_ANDROID_PACKAGE = 'com.campaignsites.app';
    process.env.MOBILE_ANDROID_CERT_SHA256 = FINGERPRINT.toLowerCase();
    const res = await assetlinks();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
        target: { namespace: 'android_app', package_name: 'com.campaignsites.app', sha256_cert_fingerprints: [FINGERPRINT] },
      },
    ]);
  });

  it('vouches for the dev edition beside the store app, each with its own key', () => {
    expect(
      assetLinks({
        MOBILE_ANDROID_PACKAGE: 'com.campaignsites.app',
        MOBILE_ANDROID_CERT_SHA256: FINGERPRINT,
        MOBILE_ANDROID_DEV_PACKAGE: 'com.campaignsites.app.dev',
        MOBILE_ANDROID_DEV_CERT_SHA256: DEV_FINGERPRINT,
      })?.map((statement) => statement.target),
    ).toEqual([
      { namespace: 'android_app', package_name: 'com.campaignsites.app', sha256_cert_fingerprints: [FINGERPRINT] },
      { namespace: 'android_app', package_name: 'com.campaignsites.app.dev', sha256_cert_fingerprints: [DEV_FINGERPRINT] },
    ]);
  });

  it('serves the dev edition alone while the store app is not configured', async () => {
    process.env.MOBILE_ANDROID_DEV_PACKAGE = 'com.campaignsites.app.dev';
    process.env.MOBILE_ANDROID_DEV_CERT_SHA256 = DEV_FINGERPRINT;
    const res = await assetlinks();
    expect(res.status).toBe(200);
    expect((await res.json()).map((s: { target: { package_name: string } }) => s.target.package_name)).toEqual([
      'com.campaignsites.app.dev',
    ]);
  });

  it('never pairs one app’s package with the other’s key', () => {
    expect(assetLinks({ MOBILE_ANDROID_PACKAGE: 'com.campaignsites.app', MOBILE_ANDROID_DEV_CERT_SHA256: DEV_FINGERPRINT })).toBeNull();
    expect(assetLinks({ MOBILE_ANDROID_DEV_PACKAGE: 'com.campaignsites.app.dev', MOBILE_ANDROID_CERT_SHA256: FINGERPRINT })).toBeNull();
  });

  it('never serves a malformed package name', () => {
    expect(assetLinks({ MOBILE_ANDROID_PACKAGE: 'com.x"}', MOBILE_ANDROID_CERT_SHA256: FINGERPRINT })).toBeNull();
  });
});

describe('Android passkey origins', () => {
  it('are the base64url SHA-256 of each configured signing certificate', () => {
    expect(
      androidPasskeyOrigins({ MOBILE_ANDROID_PACKAGE: 'com.campaignsites.app', MOBILE_ANDROID_CERT_SHA256: `${FINGERPRINT}, nonsense` }),
    ).toEqual([`android:apk-key-hash:${FINGERPRINT_B64URL}`]);
  });

  it('include the dev edition’s key, once each', () => {
    const DEV_B64URL = Buffer.from(DEV_FINGERPRINT.replace(/:/g, ''), 'hex').toString('base64url');
    expect(
      androidPasskeyOrigins({
        MOBILE_ANDROID_PACKAGE: 'com.campaignsites.app',
        MOBILE_ANDROID_CERT_SHA256: FINGERPRINT,
        MOBILE_ANDROID_DEV_PACKAGE: 'com.campaignsites.app.dev',
        MOBILE_ANDROID_DEV_CERT_SHA256: `${DEV_FINGERPRINT}, ${FINGERPRINT}`,
      }),
    ).toEqual([`android:apk-key-hash:${FINGERPRINT_B64URL}`, `android:apk-key-hash:${DEV_B64URL}`]);
  });

  it('are none while no Android app is configured', () => {
    expect(androidPasskeyOrigins({})).toEqual([]);
    expect(androidPasskeyOrigins({ MOBILE_ANDROID_CERT_SHA256: FINGERPRINT })).toEqual([]);
    expect(androidPasskeyOrigins({ MOBILE_ANDROID_DEV_CERT_SHA256: DEV_FINGERPRINT })).toEqual([]);
  });
});
