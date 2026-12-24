import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import type { CastVote, ProposalDetail as ProposalData } from '@campaignsites/api-types';
import { SIGN, STAGE } from '@campaignsites/design-tokens';
import { Button, Card, Field, Heading, KeyboardSafe, T, usePageStyle } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { StatusChip } from '@/components/status';
import { topics } from '@campaignsites/api-types/live-topics';
import { failedWith, isRefusal, useLiveRefresh, type Loader } from '@/lib/live-load';
import { actionLabel, closesIn } from '@/lib/proposals';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; proposal: ProposalData }
  | { status: 'error'; message: string };
type Decision = CastVote['decision'];

const STATUS: Record<
  string,
  {
    tone: 'success' | 'warning' | 'danger' | 'neutral';
    label: string;
    mark?: typeof STAGE.cancelled;
  }
> = {
  PENDING_VOTES: { tone: 'warning', label: 'Voting open' },
  PENDING_TIEBREAK: { tone: 'warning', label: 'Waiting for a tie-break' },
  APPROVED: { tone: 'success', label: 'Approved' },
  REJECTED: { tone: 'danger', label: 'Rejected' },
  EXPIRED: { tone: 'neutral', label: 'Expired', mark: STAGE.cancelled },
  CANCELLED: { tone: 'neutral', label: 'Withdrawn', mark: STAGE.cancelled },
};

/**
 * One proposal: what it would change, the rule it is decided by, how far it
 * is from resolving, and (for this campaign's admins) the vote. A vote is
 * cast only after a second, explicit tap that names what it does.
 */
export function ProposalDetail({
  id,
  onChanged,
}: {
  id: string;
  /** After a vote: the list beside it moves on (MOB-22). */ onChanged?: () => void;
}) {
  const t = useTheme();
  const page = usePageStyle();
  const { api } = useSession();
  const { current, overview, reload } = useWorkspace();
  const canVote = overview.status === 'ready' && overview.data.votes.canVote;
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [pending, setPending] = useState<Decision | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [voteError, setVoteError] = useState<string | null>(null);
  const [justVoted, setJustVoted] = useState<Decision | null>(null);
  const orgId = current?.id;

  const fetchIt = useCallback<Loader>(
    async (quiet, held) => {
      if (!orgId || !id) return 'ok';
      try {
        const proposal = await api.get<ProposalData>(
          `/api/tenant/${encodeURIComponent(orgId)}/governance/${encodeURIComponent(id)}`
        );
        if (quiet && held()) return 'held';
        setLoad({ status: 'ready', proposal });
        return 'ok';
      } catch (e) {
        if (quiet && held()) return 'held';
        // A quiet refresh keeps what is shown, unless the server refused it.
        setLoad((prev) =>
          prev.status === 'ready' && quiet && !isRefusal(e)
            ? prev
            : { status: 'error', message: e instanceof Error ? e.message : 'Could not load this proposal.' }
        );
        return failedWith(e);
      }
    },
    [api, orgId, id]
  );

  // PUSH-10: it follows the campaign's votes while in front, but not while a vote is being cast:
  // the confirmation and its comment stay as they are, and a change heard meanwhile loads after.
  const follow = useLiveRefresh(orgId ? [topics.org(orgId).governance] : [], fetchIt, {
    key: `proposal:${orgId ?? ''}:${id}`,
    paused: pending !== null || busy,
  });
  const fetchProposal = follow.refresh;

  const cast = async (decision: Decision) => {
    if (!orgId || !id) return;
    setBusy(true);
    setVoteError(null);
    try {
      const body: CastVote = { decision, ...(comment.trim() ? { comment: comment.trim() } : {}) };
      await api.post(
        `/api/tenant/${encodeURIComponent(orgId)}/governance/${encodeURIComponent(id)}?action=vote`,
        body
      );
      setJustVoted(decision);
      setPending(null);
      setComment('');
      await Promise.all([fetchProposal(), reload()]);
      onChanged?.();
    } catch (e) {
      setVoteError(e instanceof Error ? e.message : 'Your vote was not recorded. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!current) return null;
  if (load.status === 'loading') {
    return (
      <View style={page}>
        <Loading shape="detail" label="Loading the proposal" />
      </View>
    );
  }
  if (load.status === 'error') {
    return (
      <View style={[page, { gap: t.space(3) }]}>
        <Heading emoji={SIGN.warning} kind="body" tone="danger" role="alert">
          {load.message}
        </Heading>
        <Button
          label="Try again"
          track="proposal.retry"
          emoji={SIGN.retry}
          kind="secondary"
          onPress={() => void fetchProposal()}
        />
      </View>
    );
  }

  const p = load.proposal;
  const status = STATUS[p.status] ?? { tone: 'neutral' as const, label: p.status };
  const ours = p.votes.find((v) => v.voterOrgId === current.id);
  const open = p.status === 'PENDING_VOTES';
  const action = actionLabel(p.actionType);
  const verb = (d: Decision) => (d === 'APPROVE' ? 'Approve' : 'Reject');

  return (
    <KeyboardSafe>
      <ScrollView
        // The keyboard pushes the fields up, in landscape too (MOB-23).
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={page}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await fetchProposal();
              setRefreshing(false);
            }}
            tintColor={t.colors.accent}
          />
        }
      >
        <View style={{ gap: t.space(2) }}>
          <StatusChip tone={status.tone} label={status.label} mark={status.mark} />
          <Heading emoji={SIGN.vote} kind="title">
            {action}
          </Heading>
          <T tone="secondary">
            {p.childOrg.name}, proposed by {p.initiatorOrg.name}
          </T>
          {open ? (
            <T kind="footnote" tone="caption">
              {closesIn(p.expiresAt)}
            </T>
          ) : null}
        </View>
  
        <Card>
          <Heading emoji={SIGN.rules}>How it is decided</Heading>
          <T>{p.progress.ruleSummary}</T>
          {p.progress.totalCount > 0 ? (
            <T tone="secondary">
              {p.progress.votedCount} of {p.progress.totalCount} owners have voted.{' '}
              {p.progress.approvalPercent}% approve; it needs {p.progress.thresholdPercent}%.
            </T>
          ) : null}
          {open && !p.progress.stillReachable ? (
            <Heading emoji={SIGN.warning} kind="body" tone="warning" role="none">
              Approval can no longer reach the threshold.
            </Heading>
          ) : null}
          {p.progress.outstandingOrgNames.length > 0 ? (
            <T kind="footnote" tone="caption">
              Still to vote: {p.progress.outstandingOrgNames.join(', ')}
            </T>
          ) : null}
        </Card>
  
        {ours ? (
          <Card>
            <StatusChip
              tone={ours.decision === 'APPROVE' ? 'success' : 'danger'}
              label={ours.decision === 'APPROVE' ? 'You approved' : 'You rejected'}
            />
            <T tone="secondary">
              {justVoted ? 'Your vote is in. ' : ''}
              {current.name} voted to {ours.decision === 'APPROVE' ? 'approve' : 'reject'}
              {ours.comment ? `: “${ours.comment}”` : '.'}
            </T>
          </Card>
        ) : !open ? null : !canVote ? (
          <Card>
            <Heading emoji={SIGN.locked} kind="body" tone="secondary" role="none">
              {`Only ${current.name}’s admins and owners cast its vote.`}
            </Heading>
          </Card>
        ) : pending ? (
          <Card>
            <Heading emoji={pending === 'APPROVE' ? SIGN.approve : SIGN.reject} role="alert">
              {`${verb(pending)} “${action}” for ${p.childOrg.name}?`}
            </Heading>
            <T tone="secondary">This casts {current.name}’s vote. It can’t be changed afterwards.</T>
            <Field
              label="Comment (optional)"
              value={comment}
              onChangeText={setComment}
              maxLength={1000}
              multiline
              editable={!busy}
            />
            {voteError ? (
              <T tone="danger" role="alert">
                {voteError}
              </T>
            ) : null}
            <Button
              label={`Yes, ${verb(pending).toLowerCase()}`}
              track={pending === 'REJECT' ? 'proposal.confirm_reject' : 'proposal.confirm_approve'}
              emoji={pending === 'REJECT' ? SIGN.reject : SIGN.approve}
              kind={pending === 'REJECT' ? 'danger' : 'primary'}
              busy={busy}
              onPress={() => void cast(pending)}
            />
            <Button
              label="Cancel"
              track="proposal.cancel"
              emoji={SIGN.close}
              kind="secondary"
              disabled={busy}
              onPress={() => {
                setPending(null);
                setVoteError(null);
              }}
            />
          </Card>
        ) : (
          <View style={{ gap: t.space(2) }}>
            <Heading emoji={SIGN.vote}>{`${current.name}’s vote`}</Heading>
            <Button
              label="Approve"
              track="proposal.approve"
              emoji={SIGN.approve}
              onPress={() => setPending('APPROVE')}
            />
            <Button
              label="Reject"
              track="proposal.reject"
              emoji={SIGN.reject}
              kind="danger"
              onPress={() => setPending('REJECT')}
            />
          </View>
        )}
      </ScrollView>
    </KeyboardSafe>
  );
}
