/**
 * Status always shows a mark and a word, never colour alone, in the fixed
 * status colours, so a campaign whose own colour is red never reads as an
 * error (§5.4). The marks are the web build panel's (○ waiting, ◐ running,
 * ✓ done, ✗ failed, ⊘ cancelled): text, so they take the status colour.
 */
import { Text, View } from 'react-native';
import { STAGE } from '@campaignsites/design-tokens';
import type { WebsiteStatus } from '@campaignsites/api-types';
import { T } from './ui';
import { useTheme } from '@/theme/ThemeProvider';

type Tone = 'success' | 'warning' | 'danger' | 'neutral';
/**
 * A problem that isn't a failure (a warning, a service that is degraded), as
 * the web's Monitoring marks it: ⚠ as text, so it takes the status colour.
 */
export const CAUTION = '⚠\uFE0E';
type Mark = (typeof STAGE)[keyof typeof STAGE] | typeof CAUTION;

/** The mark for a tone, unless the chip says otherwise: something waiting is ○, under way is ◐. */
const MARK: Record<Tone, Mark> = { success: STAGE.done, danger: STAGE.failed, warning: STAGE.waiting, neutral: STAGE.waiting };

/** Inside a row that is itself a button, the chip isn't its own element (`accessible={false}`): the row's label says it. */
export function StatusChip({ tone, label, mark, accessible = true }: { tone: Tone; label: string; mark?: Mark; accessible?: boolean }) {
  const t = useTheme();
  const color = tone === 'neutral' ? t.colors.textSecondary : t.colors[tone];
  return (
    <View
      accessible={accessible}
      accessibilityLabel={accessible ? label : undefined}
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
      <Text accessible={false} importantForAccessibility="no" maxFontSizeMultiplier={2} style={{ color, fontSize: t.type.footnote, fontWeight: '700' }}>
        {mark ?? MARK[tone]}
      </Text>
      <T kind="footnote" style={{ color, fontWeight: '600' }}>
        {label}
      </T>
    </View>
  );
}

const SITE_STATUS: Record<WebsiteStatus, { tone: Tone; label: string; mark?: Mark }> = {
  DRAFT: { tone: 'neutral', label: 'Draft' },
  BUILDING: { tone: 'warning', label: 'Building', mark: STAGE.running },
  AUDITING: { tone: 'warning', label: 'Checking', mark: STAGE.running },
  DEPLOYING: { tone: 'warning', label: 'Publishing', mark: STAGE.running },
  PUBLISHED: { tone: 'success', label: 'Published' },
  FAILED: { tone: 'danger', label: 'Build failed' },
};

export function SiteStatus({ status }: { status: WebsiteStatus }) {
  const s = SITE_STATUS[status] ?? { tone: 'neutral' as const, label: status };
  return <StatusChip tone={s.tone} label={s.label} mark={s.mark} />;
}
