/**
 * The reason an admin action asks for (MOB-31 on), as the web does: a sheet
 * with what will happen, a reason of at least 10 characters (kept in the
 * audit log), and the action's button. On a phone the sheet fills the
 * screen; on a wider window it is a sized card over the dimmed app, like
 * the campaign switcher. A destructive action then asks for the person's
 * passkey (MOB-28) before it is sent. The screen mounts a fresh sheet for
 * each action (a `key`), so a reason never carries over to the next one.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Modal, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SIGN } from '@campaignsites/design-tokens';
import { Button, Field, Heading, KeyboardSafe, T, Tap, usePageStyle } from './ui';
import { useReduceMotion } from '@/lib/motion';
import { useWindowClass } from '@/lib/window-class';
import { useTheme } from '@/theme/ThemeProvider';

export const MIN_REASON = 10;

export type ReasonSheetProps = {
  open: boolean;
  emoji: string;
  title: string;
  /** What will happen, in a sentence or two. */
  explain: string;
  confirmLabel: string;
  confirmEmoji: string;
  danger?: boolean;
  /** Said under the button when the passkey will be asked for. */
  confirmsWithPasskey?: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
};

export function ReasonSheet(props: ReasonSheetProps) {
  const t = useTheme();
  const page = usePageStyle(3);
  const reduceMotion = useReduceMotion();
  const sized = useWindowClass().windowClass !== 'compact';
  const [reason, setReason] = useState('');
  const ready = reason.trim().length >= MIN_REASON;
  const close = () => {
    if (props.busy) return;
    props.onClose();
  };
  // iOS doesn't read a new alert on its own.
  useEffect(() => {
    // Android hears the error's alert heading; VoiceOver needs telling.
    if (props.error && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(props.error);
  }, [props.error]);

  return (
    <Modal
      visible={props.open}
      animationType={reduceMotion || sized ? 'fade' : 'slide'}
      transparent={sized}
      presentationStyle={sized ? 'overFullScreen' : 'pageSheet'}
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
      onRequestClose={close}
    >
      {sized ? (
        <Tap
          track="reason_sheet.dismiss"
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          focusable={false}
          tabIndex={-1}
          pointer={false}
          onPress={close}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(3, 7, 18, 0.6)' }}
        />
      ) : null}
      <SafeAreaView
        pointerEvents="box-none"
        style={sized ? { flex: 1, justifyContent: 'center', alignItems: 'center', padding: t.space(6) } : { flex: 1, backgroundColor: t.colors.background }}
      >
        <KeyboardSafe>
          {/* On a wide window the card sits in the middle, on Android too (where KeyboardSafe is a view of its own). */}
          <View pointerEvents="box-none" style={sized ? { flex: 1, width: '100%', justifyContent: 'center', alignItems: 'center' } : { flex: 1 }}>
          <ScrollView
            accessibilityViewIsModal
            onAccessibilityEscape={close}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            style={
              sized
                ? { flexGrow: 0, width: '100%', maxWidth: 540, maxHeight: '80%', backgroundColor: t.colors.background, borderRadius: t.radii.card * 1.5, borderWidth: 1, borderColor: t.colors.border }
                : undefined
            }
            contentContainerStyle={page}
          >
            {/* The action itself is counted by the button that opened the sheet (admin_user.suspend, …). */}
            <Heading emoji={props.emoji} kind="title">
              {props.title}
            </Heading>
            <T tone="secondary">{props.explain}</T>
            <Field
              label="Reason (recorded in the audit log)"
              value={reason}
              onChangeText={setReason}
              multiline
              maxLength={500}
              placeholder={`At least ${MIN_REASON} characters`}
              editable={!props.busy}
              style={{ minHeight: 96, textAlignVertical: 'top' }}
            />
            {props.error ? (
              <Heading emoji={SIGN.warning} kind="footnote" tone="danger" role="alert">
                {props.error}
              </Heading>
            ) : null}
            {/* Before the button, so a screen reader hears it first. */}
            {props.confirmsWithPasskey ? (
              <T kind="footnote" tone="caption">
                You’ll confirm it’s you with your passkey.
              </T>
            ) : null}
            <Button
              label={props.confirmLabel}
              track="reason_sheet.confirm"
              emoji={props.confirmEmoji}
              kind={props.danger ? 'danger' : 'primary'}
              busy={props.busy}
              disabled={!ready}
              hint={ready ? undefined : `Give a reason of at least ${MIN_REASON} characters first.`}
              onPress={() => props.onConfirm(reason.trim())}
            />
            <View style={{ height: t.space(1) }} />
            <Button label="Cancel" track="reason_sheet.cancel" emoji={SIGN.close} kind="secondary" disabled={props.busy} onPress={close} />
          </ScrollView>
          </View>
        </KeyboardSafe>
      </SafeAreaView>
    </Modal>
  );
}
