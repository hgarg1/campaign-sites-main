import { useLocalSearchParams } from 'expo-router';
import { ProposalDetail } from '@/components/ProposalDetail';
import { isId, useMoveToPane } from '@/lib/split';

/**
 * One proposal (components/ProposalDetail). At expanded width it belongs beside the
 * list in Votes (MOB-22): a proposal open here when the window widens goes back
 * there, and links open it there directly (lib/split useOpenItem).
 */
export default function Proposal() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const moving = useMoveToPane(isId(id) ? `/proposal/${id}` : '');
  if (moving) return null;
  return <ProposalDetail id={id} />;
}
