/**
 * List and detail side by side (MOB-22, plan §14.2). At expanded width Sites,
 * Votes and Activity show the open item beside the list. Which item is open
 * is the tab's `open` parameter, so it is in the route: it stays through
 * rotation and resizing, and a link can name it. Narrower, the item is its own
 * screen, pushed as before; an item open in the pane when the window narrows
 * is pushed then, and one pushed when it widens moves into the pane.
 */
import { useCallback, useEffect } from 'react';
import { AccessibilityInfo, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useNavigation, useRouter, type Href } from 'expo-router';
import { windowClass } from './window-class';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

/** An item Activity can open beside its list: a site or a proposal ("site/abc"). */
const PANE_ITEM = /^(site|proposal)\/[A-Za-z0-9_-]{1,64}$/;
export function isPaneItem(value: string): boolean {
  return PANE_ITEM.test(value);
}

/** The navigation rail's width (the tabs at expanded width, MOB-21). */
export const RAIL = 88;
/** The narrowest an open item may be beside its list, at the standard text size. */
const MIN_DETAIL = 360;

/**
 * List and detail for a window (MOB-22, and MOB-26's pass at 200% text):
 * the list pane is Material's list-detail width, wider on a larger window and
 * with larger text (up to 1.5 times, and never past 45% of the window). They
 * sit side by side when the window is expanded and the item still has room
 * beside the list; otherwise the item is its own screen, as on a phone, which
 * is what iOS and Material do with accessibility text sizes.
 */
export function splitLayout(width: number, fontScale = 1): { split: boolean; listWidth: number } {
  const grow = Math.min(Math.max(fontScale, 1), 1.5);
  const listWidth = Math.min(Math.round((width >= 1200 ? 400 : 340) * grow), Math.floor(width * 0.45));
  const split = windowClass(width) === 'expanded' && width - RAIL - listWidth >= Math.round(MIN_DETAIL * grow);
  return { split, listWidth };
}

/** Whether lists show their open item beside them (splitLayout). */
export function useSplit(): boolean {
  const { width, fontScale } = useWindowDimensions();
  return splitLayout(width, fontScale).split;
}

/** Where an item opens at expanded width: its tab, with it beside the list. */
export function paneHref(path: string): Href | null {
  const site = /^\/site\/([A-Za-z0-9_-]{1,64})$/.exec(path);
  if (site) return { pathname: '/sites', params: { open: site[1] } };
  const proposal = /^\/proposal\/([A-Za-z0-9_-]{1,64})$/.exec(path);
  if (proposal) return { pathname: '/votes', params: { open: proposal[1] } };
  return null;
}

/**
 * Opens an item's screen ("/site/abc") from anywhere: at expanded width, its
 * tab with the item beside the list; narrower, the screen itself.
 */
export function useOpenItem(): (path: string) => void {
  const split = useSplit();
  const router = useRouter();
  return useCallback(
    (path: string) => {
      const pane = split ? paneHref(path) : null;
      if (pane) router.navigate(pane);
      else router.push(path as Href);
    },
    [split, router],
  );
}

/**
 * On an item's own screen: when the window is (or becomes) expanded, go back
 * to its tab with the item beside the list. Back, not forward: the tabs are
 * already under this screen, so no second copy of them is stacked.
 */
export function useMoveToPane(path: string): boolean {
  const split = useSplit();
  const router = useRouter();
  const pane = split ? paneHref(path) : null;
  useEffect(() => {
    if (pane) router.dismissTo(pane);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [split, path, router]);
  return Boolean(pane);
}

/**
 * The open item of a list. `valid` checks the parameter (it can come from a
 * link); `detail` is the item's own screen, for narrower windows; `orgId` is
 * the open campaign. The campaign an item was chosen in is the `in` parameter:
 * while another campaign is open the item is not shown, as its id means
 * nothing there (and it is shown again on going back). It isn't cleared then:
 * choosing a notification's item in another campaign sets the parameters and
 * switches campaign in the same moment, and parameters land a beat later. An
 * item opened by a link belongs to the campaign open at the time.
 */
export function useSelection(valid: (open: string) => boolean, detail: (open: string) => string, orgId: string | undefined) {
  const split = useSplit();
  const router = useRouter();
  // This tab's own navigation: the parameters are this tab's, not the focused screen's.
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ open?: string; in?: string }>();
  const open = typeof params.open === 'string' && valid(params.open) ? params.open : undefined;
  const chosenIn = typeof params.in === 'string' && isId(params.in) ? params.in : undefined;
  const here = Boolean(open) && (chosenIn === undefined || chosenIn === orgId);

  useEffect(() => {
    if (!open) return;
    // Opened by a link: it belongs to the campaign open now.
    if (chosenIn === undefined && orgId && split) navigation.setParams({ in: orgId } as never);
    // The window narrowed with an item open beside the list: in the tab in
    // front, it becomes its own screen (if it is this campaign's); in the
    // others, it just closes.
    if (!split) {
      navigation.setParams({ open: undefined, in: undefined } as never);
      if (here && navigation.isFocused()) router.push(detail(open) as Href);
    }
  }, [split, open, here, chosenIn, orgId, navigation, router, detail]);

  const select = useCallback(
    (item: string, options: { org?: string; name?: string } = {}) => {
      if (split) {
        navigation.setParams({ open: item, in: options.org ?? orgId } as never);
        // Screen readers stay on the list: say what appeared beside it.
        if (options.name) AccessibilityInfo.announceForAccessibility(`${options.name}, shown beside the list`);
      } else router.push(detail(item) as Href);
    },
    [split, router, navigation, detail, orgId],
  );

  return { split, open: split && here ? open : undefined, select };
}
