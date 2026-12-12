/**
 * LIVE-1 / LIVE-2 / LIVE-3: the live refresh hook, topics and the indicator.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CADENCE_MS, LiveAuthError, LiveGoneError, MIN_GAP_MS, announceChange, resetLiveForTests, topicMatches, useLiveRefresh, type LiveOptions } from '@/lib/live';
import { LiveIndicator } from '@/components/ui/LiveIndicator';

let root: Root;
let host: HTMLDivElement;
let hidden = false;
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });

function Probe({ refresh, opts }: { refresh: () => unknown; opts?: LiveOptions }) {
  useLiveRefresh(refresh, opts);
  return null;
}
const render = async (el: React.ReactElement) => act(async () => root.render(el));
const flush = async () => act(async () => undefined);
const advance = async (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Math, 'random').mockReturnValue(0);
  hidden = false;
  resetLiveForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('useLiveRefresh', () => {
  it('refreshes on the cadence while visible, not on mount (the page loads itself)', async () => {
    const refresh = jest.fn();
    await render(<Probe refresh={refresh} />);
    expect(refresh).not.toHaveBeenCalled();
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('asks nothing while the tab is hidden, and refreshes at once on coming back', async () => {
    const refresh = jest.fn();
    await render(<Probe refresh={refresh} />);
    hidden = true;
    await advance(CADENCE_MS.normal * 3);
    expect(refresh).not.toHaveBeenCalled();
    hidden = false;
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('waits while paused, then runs the refresh it skipped', async () => {
    const refresh = jest.fn();
    await render(<Probe refresh={refresh} opts={{ paused: true }} />);
    await advance(CADENCE_MS.normal);
    expect(refresh).not.toHaveBeenCalled();
    await render(<Probe refresh={refresh} opts={{ paused: false }} />);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('never runs two at once, nor two within the minimum gap', async () => {
    let finish: () => void = () => undefined;
    const refresh = jest.fn(() => new Promise<void>((r) => (finish = r)));
    await render(<Probe refresh={refresh} opts={{ topics: ['x'] }} />);
    await advance(MIN_GAP_MS);
    await act(async () => announceChange('x'));
    await act(async () => announceChange('x'));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(refresh).toHaveBeenCalledTimes(1);
    // The one asked for meanwhile runs once the gap has passed.
    await advance(MIN_GAP_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('cancels a refresh under way when an action pauses it, and runs it again after', async () => {
    const signals: AbortSignal[] = [];
    let finish: () => void = () => undefined;
    const refresh = jest.fn((signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<void>((r) => (finish = r));
    });
    await render(<Probe refresh={refresh} />);
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(1);
    await render(<Probe refresh={refresh} opts={{ paused: true }} />);
    expect(signals[0].aborted).toBe(true);
    await act(async () => finish());
    await render(<Probe refresh={refresh} opts={{ paused: false }} />);
    await advance(MIN_GAP_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(signals[1].aborted).toBe(false);
  });

  it('lets a failing loader back off: a topic does not jump the queue', async () => {
    const refresh = jest.fn().mockRejectedValue(new Error('down'));
    await render(<Probe refresh={refresh} opts={{ topics: ['x'] }} />);
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => announceChange('x'));
    await advance(MIN_GAP_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('eases a working cadence from 4 s toward 15 s, and keeps a fast one steady', async () => {
    const working = jest.fn();
    await render(<Probe refresh={working} opts={{ cadence: 'working' }} />);
    await advance(CADENCE_MS.working);
    expect(working).toHaveBeenCalledTimes(1);
    await advance(CADENCE_MS.working);
    expect(working).toHaveBeenCalledTimes(1); // the next waits 5.2 s
    await advance(1_200);
    expect(working).toHaveBeenCalledTimes(2);
    const fast = jest.fn();
    await render(<Probe refresh={fast} opts={{ cadence: 'fast' }} />);
    for (let i = 0; i < 3; i++) await advance(CADENCE_MS.fast);
    expect(fast).toHaveBeenCalledTimes(3);
  });

  it('backs off after failures and recovers', async () => {
    const refresh = jest.fn().mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down')).mockResolvedValue(undefined);
    await render(<Probe refresh={refresh} />);
    await advance(CADENCE_MS.normal); // fails: next in 15 s
    await advance(CADENCE_MS.normal); // fails: next in 30 s
    expect(refresh).toHaveBeenCalledTimes(2);
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(2);
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('stops on a 401 and does not loop', async () => {
    const refresh = jest.fn().mockRejectedValue(new LiveAuthError(401));
    await render(<Probe refresh={refresh} opts={{ topics: ['x'] }} />);
    await advance(CADENCE_MS.normal);
    await advance(CADENCE_MS.maxBackoff * 3);
    await act(async () => announceChange('x'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('after a 403 checks once a minute, and follows again when access returns (LIVE-14)', async () => {
    let refused = true;
    const refresh = jest.fn(async () => {
      if (refused) throw new LiveAuthError(403);
    });
    await render(<Probe refresh={refresh} />);
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(CADENCE_MS.maxBackoff - 1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    refused = false;
    await advance(CADENCE_MS.maxBackoff);
    expect(refresh).toHaveBeenCalledTimes(3);
    // Access is back: the ordinary cadence again.
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it('while refused, an announced change or coming back asks at once; focus does not', async () => {
    const refresh = jest.fn().mockRejectedValue(new LiveAuthError(403));
    await render(<Probe refresh={refresh} opts={{ topics: ['org:1'] }} />);
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(MIN_GAP_MS);
    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => announceChange('org:1'));
    expect(refresh).toHaveBeenCalledTimes(2);
    await advance(MIN_GAP_MS);
    hidden = true;
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    hidden = false;
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('refreshes at once for a matching topic only', async () => {
    const refresh = jest.fn();
    await render(<Probe refresh={refresh} opts={{ topics: ['org:1'] }} />);
    await advance(MIN_GAP_MS);
    await act(async () => announceChange('org:2', 'org:10'));
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => announceChange('org:1:team'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('stops when unmounted or disabled', async () => {
    const refresh = jest.fn();
    await render(<Probe refresh={refresh} opts={{ enabled: false }} />);
    await advance(CADENCE_MS.slow * 2);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('useLiveRefresh: edges', () => {
  it('does not spin while a slow refresh is under way', async () => {
    const refresh = jest.fn(() => new Promise<void>(() => undefined)); // never answers
    await render(<Probe refresh={refresh} opts={{ cadence: 'fast', topics: ['x'] }} />);
    await advance(CADENCE_MS.fast);
    await act(async () => announceChange('x'));
    const before = jest.getTimerCount();
    for (let i = 0; i < 20; i++) await advance(CADENCE_MS.fast);
    expect(jest.getTimerCount()).toBeLessThanOrEqual(Math.max(before, 1));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('stops on a 404 and says so once', async () => {
    const onGone = jest.fn();
    const refresh = jest.fn().mockRejectedValue(new LiveGoneError());
    await render(
      <>
        <Probe refresh={refresh} opts={{ onGone }} />
        <LiveIndicator />
      </>,
    );
    await advance(CADENCE_MS.normal);
    await advance(CADENCE_MS.maxBackoff * 2);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(onGone).toHaveBeenCalledTimes(1);
    // Out of the indicator: nothing on the page is live now.
    expect(host.textContent).toBe('');
  });

  it('keeps saying Signed out when an edit starts and ends afterwards', async () => {
    const refresh = jest.fn().mockRejectedValue(new LiveAuthError(401));
    const page = (editing: boolean) => (
      <>
        <Probe refresh={refresh} opts={{ editing }} />
        <LiveIndicator />
      </>
    );
    await render(page(false));
    await advance(CADENCE_MS.normal);
    await render(page(true));
    await render(page(false));
    expect(host.textContent).toContain('Signed out');
  });

  it('coming back online ends a back-off and refreshes at once', async () => {
    const refresh = jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(undefined);
    await render(<Probe refresh={refresh} />);
    await advance(CADENCE_MS.normal);
    await advance(MIN_GAP_MS);
    await act(async () => void window.dispatchEvent(new Event('online')));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('asks once when focus and visibility arrive together', async () => {
    const refresh = jest.fn();
    await render(<Probe refresh={refresh} />);
    await advance(MIN_GAP_MS);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await advance(MIN_GAP_MS * 2);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('topicMatches', () => {
  it('matches the topic, what is under it and what it is under; nothing beside it', () => {
    expect(topicMatches('org:1', 'org:1')).toBe(true);
    expect(topicMatches('org:1', 'org:1:team')).toBe(true);
    expect(topicMatches('org:1:team', 'org:1')).toBe(true);
    expect(topicMatches('org:1', 'org:10')).toBe(false);
    expect(topicMatches('org:10:team', 'org:1')).toBe(false);
    expect(topicMatches('org:1:team', 'org:1:billing')).toBe(false);
  });
});

describe('LiveIndicator', () => {
  const Page = ({ refresh, opts }: { refresh: () => unknown; opts?: LiveOptions }) => (
    <>
      <Probe refresh={refresh} opts={opts} />
      <LiveIndicator />
    </>
  );

  it('shows nothing on a page with nothing live, or only the portal chrome', async () => {
    await render(<LiveIndicator />);
    expect(host.textContent).toBe('');
    await render(<Page refresh={jest.fn()} opts={{ indicator: false }} />);
    expect(host.textContent).toBe('');
  });

  it('says Live, then retrying after two misses in a row (not one), then Live again', async () => {
    const refresh = jest.fn().mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down')).mockResolvedValue(undefined);
    await render(<Page refresh={refresh} />);
    expect(host.textContent).toContain('Live');
    await advance(CADENCE_MS.normal);
    await flush();
    expect(host.textContent).not.toContain('retrying');
    await advance(CADENCE_MS.normal);
    await flush();
    expect(host.textContent).toContain('Couldn’t refresh — retrying');
    await advance(CADENCE_MS.normal * 2);
    await flush();
    expect(host.textContent).not.toContain('retrying');
  });

  it('speaks one sentence, not the visible label as well', async () => {
    await render(<Page refresh={jest.fn()} />);
    const spoken = Array.from(host.querySelectorAll('[role="status"] *'))
      .filter((n) => !n.closest('[aria-hidden="true"]') && n.childElementCount === 0)
      .map((n) => n.textContent)
      .join(' ');
    expect(spoken).toBe('Live: this page updates on its own.');
    expect(host.querySelector('[tabindex]')).toBeNull();
  });

  it('says the session ended, with a way to sign in', async () => {
    await render(<Page refresh={jest.fn().mockRejectedValue(new LiveAuthError(401))} />);
    await advance(CADENCE_MS.normal);
    await flush();
    expect(host.textContent).toContain('Signed out');
    expect(host.querySelector('a[href="/login"]')).not.toBeNull();
  });

  it('says it is paused as soon as an edit starts, and never for an action under way', async () => {
    await render(<Page refresh={jest.fn()} opts={{ paused: true }} />);
    await advance(CADENCE_MS.normal);
    expect(host.textContent).not.toContain('Paused');
    await render(<Page refresh={jest.fn()} opts={{ editing: true }} />);
    expect(host.textContent).toContain('Paused while you edit');
    await render(<Page refresh={jest.fn()} opts={{ editing: false }} />);
    expect(host.textContent).not.toContain('Paused');
  });
});
