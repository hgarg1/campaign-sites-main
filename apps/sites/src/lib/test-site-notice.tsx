/**
 * PW-415: what a visitor sees on a test site, one built to test the platform
 * rather than for a real campaign. A banner on every page, and a notice over
 * the first page of a visit that has to be acknowledged.
 *
 * Pages are cached and shared by every visitor, so the "seen it" state lives
 * in the browser: the notice is a plain <dialog open> that closes with
 * <form method="dialog"> even without JavaScript, and a small inline script
 * (the CSP allows inline scripts) keeps it closed for the rest of the visit.
 */
export const TEST_NOTICE_ID = 'cs-test-notice';
const SEEN_KEY = 'cs-test-notice-seen';

export const TEST_NOTICE_SCRIPT = `(function(){var o=document.getElementById('${TEST_NOTICE_ID}');if(!o)return;var k='${SEEN_KEY}';try{if(sessionStorage.getItem(k)){o.remove();return}}catch(e){}var d=o.querySelector('dialog');d.addEventListener('close',function(){try{sessionStorage.setItem(k,'1')}catch(e){}o.remove()});document.addEventListener('keydown',function(e){if(e.key==='Escape'&&d.open)d.close()});var b=d.querySelector('button');if(b)b.focus()})();`;

export const TEST_BANNER_TEXT = 'Test site: this is not a real campaign. Nothing you enter here is sent or stored.';

export function TestSiteBanner() {
  return (
    <div className="test-site-bar" role="note">
      <strong>Test site:</strong> this is not a real campaign. Nothing you enter here is sent or stored.
    </div>
  );
}

export function TestSiteDialog() {
  return (
    <>
      <div className="test-site-overlay" id={TEST_NOTICE_ID}>
        <dialog open aria-labelledby="cs-test-notice-title" aria-describedby="cs-test-notice-body">
          <h2 id="cs-test-notice-title">This is a test site</h2>
          <div id="cs-test-notice-body">
            <p>
              It was made to test Campaign Sites, a website builder for political campaigns. It is not a real campaign: the candidate, the positions and everything else on it may be
              made up, and no one named here has endorsed it.
            </p>
            <p>Its forms send and store nothing, and you cannot donate here. Please do not follow its donation links.</p>
          </div>
          <form method="dialog">
            <button type="submit">I understand</button>
          </form>
        </dialog>
      </div>
      <script dangerouslySetInnerHTML={{ __html: TEST_NOTICE_SCRIPT }} />
    </>
  );
}
