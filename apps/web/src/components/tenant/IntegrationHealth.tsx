/**
 * PW-402: an integration's credential health, as last checked. "Checking" is
 * shown until the first result arrives (normally within a minute of saving).
 */
const STYLE: Record<string, { label: string; cls: string }> = {
  ok: { label: 'Credentials OK', cls: 'bg-green-50 text-green-800 border-green-200' },
  failing: { label: 'Needs attention', cls: 'bg-red-50 text-red-800 border-red-200' },
  unverified: { label: 'Format checked', cls: 'bg-gray-50 text-gray-700 border-gray-200' },
  unchecked: { label: 'Checking…', cls: 'bg-gray-50 text-gray-600 border-gray-200' },
};

export function IntegrationHealth({ status, message, checkedAt }: { status?: string | null; message?: string | null; checkedAt?: string | null }) {
  const s = STYLE[status ?? 'unchecked'] ?? STYLE.unchecked;
  return (
    <div className={`mt-2 inline-flex max-w-xl flex-col rounded border px-2 py-1 text-xs ${s.cls}`} role="status">
      <span className="font-semibold">{s.label}</span>
      {message && <span>{message}</span>}
      {checkedAt && <span className="opacity-75">Checked {new Date(checkedAt).toLocaleString()}</span>}
    </div>
  );
}
