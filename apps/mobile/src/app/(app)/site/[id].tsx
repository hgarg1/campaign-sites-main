import { useLocalSearchParams } from 'expo-router';
import { SiteDetail } from '@/components/SiteDetail';
import { isId, useMoveToPane } from '@/lib/split';

/**
 * One site (components/SiteDetail). At expanded width it belongs beside the
 * list in Sites (MOB-22): a site open here when the window widens goes back
 * there, and links open it there directly (lib/split useOpenItem).
 */
export default function Site() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const moving = useMoveToPane(isId(id) ? `/site/${id}` : '');
  if (moving) return null;
  return <SiteDetail id={id} />;
}
