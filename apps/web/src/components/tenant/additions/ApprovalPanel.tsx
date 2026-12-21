'use client';

import { useEffect, useId, useState } from 'react';
import { readJson, type Addition } from './shared';

/** What the request route says about approving this request, for this user (lib/addition-approval.ts). */
export interface ApprovalContext {
  approval: { status: string; requestedAt: string; expiresAt: string; decidedAt: string | null; note: string | null; decidedBy: string | null } | null;
  canDecide: boolean;
  canPublish: boolean;
  approvers: { selfApproval: boolean; count: number } | { blocked: string } | null;
  liveUrl: string | null;
  reviewFlagged: boolean | null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Should the panel show at all for this request and user? */
export function showsApproval(a: Addition, ctx: ApprovalContext | null, mine: boolean): boolean {
  if (!ctx) return false;
  if (a.status === 'PREVIEW_READY') return mine && !!ctx.approvers;
  return ['AWAITING_APPROVAL', 'APPROVED', 'LIVE'].includes(a.status) || (a.status === 'REJECTED' && !!ctx.approval);
}

/**
 * ADD-10: the approval step of a request. The requester asks; an approver
 * approves or turns it down (with a note the requester sees); an approval a
 * policy holds waits for someone who may publish; a live one links to the page.
 */
export function ApprovalPanel({
  apiBase,
  addition,
  ctx,
  mine,
  onChanged,
  onHold,
}: {
  apiBase: string;
  addition: Addition;
  ctx: ApprovalContext;
  mine: boolean;
  onChanged: (message: string) => void;
  /** LIVE: a decision under way (`busy`), or a rejection note being written (`editing`): the page waits. */
  onHold?: (hold: { busy: boolean; editing: boolean }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const noteId = useId();
  useEffect(() => {
    onHold?.({ busy, editing: rejecting });
    // Gone from the page (its status moved on): it holds nothing any more.
    return () => onHold?.({ busy: false, editing: false });
  }, [busy, rejecting, onHold]);

  const call = async (url: string, body: unknown, done: (d: Record<string, unknown>) => string) => {
    setBusy(true);
    setError(null);
    try {
      const d = await readJson<Record<string, unknown>>(await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }));
      setRejecting(false);
      setNote('');
      onChanged(done(d));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  };
  const decide = (decision: 'approve' | 'reject') =>
    call(`${apiBase}/releases/${addition.previewReleaseId}/approve`, { decision, ...(decision === 'reject' && note.trim() ? { note: note.trim() } : {}) }, (d) =>
      decision === 'reject' ? 'Turned down. The requester can see your note.' : d.live ? 'Approved. It is live now.' : `Approved. ${typeof d.held === 'string' ? d.held : 'It waits for someone who may publish.'}`,
    );

  const self = mine && ctx.canDecide;
  const a = ctx.approval;

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6" aria-labelledby="approval-title">
      <h2 id="approval-title" className="text-sm font-semibold text-gray-900">
        {addition.status === 'LIVE' ? 'Live' : 'Approval'}
      </h2>

      {addition.status === 'PREVIEW_READY' && ctx.approvers && (
        <div className="mt-2">
          {'blocked' in ctx.approvers ? (
            <p className="text-sm text-amber-800">{ctx.approvers.blocked}</p>
          ) : (
            <>
              <p className="text-sm text-gray-700">
                {ctx.approvers.selfApproval
                  ? 'You are the only approver in your organization, so you decide whether it goes live.'
                  : `When you are happy with the preview, ask for approval. ${ctx.approvers.count === 1 ? 'One approver' : `${ctx.approvers.count} approvers`} will be asked; one decision is enough.`}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => call(`${apiBase}/additions/${addition.id}/request-approval`, {}, (d) => (d.selfApproval ? 'Asked. You can approve it below.' : 'Asked. The approvers have been told.'))}
                className="mt-3 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {busy ? 'Asking…' : 'Ask for approval'}
              </button>
            </>
          )}
        </div>
      )}

      {addition.status === 'AWAITING_APPROVAL' && a && (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-gray-700">
            Asked {day(a.requestedAt)}. If nobody decides, it expires on {day(a.expiresAt)}.
          </p>
          {ctx.canDecide && (
            <>
              {ctx.reviewFlagged && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="note">
                  The automatic review asked for a careful human look at the wording. Read the preview and the words below in full before approving.
                </p>
              )}
              {self && <p className="text-sm text-gray-600">This is your own request. You may approve it because you are the only approver.</p>}
              {!rejecting ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={() => decide('approve')} className="rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50">
                    {busy ? 'Saving…' : 'Approve and put live'}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setRejecting(true)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50">
                    Turn it down
                  </button>
                </div>
              ) : (
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <label htmlFor={noteId} className="text-sm font-medium text-gray-800">
                    Why? <span className="font-normal text-gray-500">(optional; the requester sees it)</span>
                  </label>
                  <textarea id={noteId} value={note} maxLength={500} rows={3} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 p-2 text-sm" />
                  <div className="mt-2 flex gap-2">
                    <button type="button" disabled={busy} onClick={() => decide('reject')} className="rounded-lg bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50">
                      {busy ? 'Saving…' : 'Turn it down'}
                    </button>
                    <button type="button" onClick={() => setRejecting(false)} className="rounded-lg px-3 py-1.5 text-sm text-gray-700 hover:bg-white">
                      Back
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
          {!ctx.canDecide && mine && <p className="text-sm text-gray-600">An approver in your organization decides. You will be told either way.</p>}
        </div>
      )}

      {addition.status === 'APPROVED' && (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-gray-700">
            Approved{a?.decidedBy ? ` by ${a.decidedBy}` : ''}. It goes live when someone who may publish the site puts it live.
          </p>
          {ctx.canPublish && (
            <button
              type="button"
              disabled={busy}
              onClick={() => call(`${apiBase}/publish`, { releaseId: addition.previewReleaseId }, () => 'Published. It is live now.')}
              className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {busy ? 'Publishing…' : 'Put it live'}
            </button>
          )}
        </div>
      )}

      {addition.status === 'LIVE' && (
        <div className="mt-2">
          <p className="text-sm text-gray-700">It is on the live site{a?.decidedBy ? `, approved by ${a.decidedBy}` : ''}.</p>
          {ctx.liveUrl && (
            <a href={ctx.liveUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50">
              {addition.newPage ? 'See the new page' : 'See it on the site'} <span aria-hidden="true">↗</span>
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </div>
      )}

      {addition.status === 'REJECTED' && a && (
        <div className="mt-2 rounded-lg bg-gray-50 p-3">
          <p className="text-sm text-gray-800">Turned down{a.decidedBy ? ` by ${a.decidedBy}` : ''}{a.decidedAt ? ` on ${day(a.decidedAt)}` : ''}.</p>
          {a.note && <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-700">“{a.note}”</p>}
        </div>
      )}

      {error && (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
