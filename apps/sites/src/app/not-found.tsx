/**
 * Anything the routes below do not catch. Next embeds this boundary in every
 * page's payload, campaign pages included, so it stays small and names no
 * one: the platform's own page for an empty address is no-site/ (PW-417).
 */
export default function NotFound() {
  return (
    <main className="notice">
      <h1>Nothing here</h1>
      <p className="muted">Check the address, or ask the campaign for its link.</p>
    </main>
  );
}
