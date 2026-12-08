/**
 * Status always shows an icon and a word, never colour alone, in the fixed
 * status colours, so a campaign whose own colour is red never reads as an
 * error (§5.4).
 */
import { View } from 'react-native';
import { CircleAlert, CircleCheck, CircleDashed, Clock } from 'lucide-react-native';
import type { WebsiteStatus } from '@campaignsites/api-types';
import { T } from './ui';
import { useTheme } from '@/theme/ThemeProvider';

type Tone = 'success' | 'warning' | 'danger' | 'neutral';

export function StatusChip({ tone, label }: { tone: Tone; label: string }) {
  const t = useTheme();
  const color = tone === 'neutral' ? t.colors.textSecondary : t.colors[tone];
  const Icon = tone === 'success' ? CircleCheck : tone === 'danger' ? CircleAlert : tone === 'warning' ? Clock : CircleDashed;
  return (
    <View
      accessible
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
        borderRadius: t.radii.chip,
        borderWidth: 1,
        borderColor: color,
        paddingHorizontal: 8,
        paddingVertical: 2,
      }}
    >
      <Icon color={color} size={14} />
      <T kind="footnote" style={{ color, fontWeight: '600' }}>
        {label}
      </T>
    </View>
  );
}

const SITE_STATUS: Record<WebsiteStatus, { tone: Tone; label: string }> = {
  DRAFT: { tone: 'neutral', label: 'Draft' },
  BUILDING: { tone: 'warning', label: 'Building' },
  AUDITING: { tone: 'warning', label: 'Checking' },
  DEPLOYING: { tone: 'warning', label: 'Publishing' },
  PUBLISHED: { tone: 'success', label: 'Published' },
  FAILED: { tone: 'danger', label: 'Build failed' },
};

export function SiteStatus({ status }: { status: WebsiteStatus }) {
  const s = SITE_STATUS[status] ?? { tone: 'neutral' as const, label: status };
  return <StatusChip tone={s.tone} label={s.label} />;
}
