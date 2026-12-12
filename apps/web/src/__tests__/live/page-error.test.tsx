/**
 * LIVE-18: a background refresh clears an error from loading, never one from
 * the person's own action.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { usePageError } from '@/lib/live/form';

let api: ReturnType<typeof usePageError<string>>;
function Probe() {
  api = usePageError<string>();
  return null;
}
let root: Root;
beforeEach(async () => {
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Probe />));
});
afterEach(() => act(() => root.unmount()));

describe('usePageError', () => {
  it('a refresh that worked clears a load error', async () => {
    await act(async () => api.setLoadError('Could not load'));
    expect(api.error).toBe('Could not load');
    await act(async () => api.clearLoadError());
    expect(api.error).toBeNull();
  });

  it('keeps an action error through a refresh, until the next action', async () => {
    await act(async () => api.setActionError('That name is taken'));
    await act(async () => api.clearLoadError());
    expect(api.error).toBe('That name is taken');
    await act(async () => api.setActionError(null));
    expect(api.error).toBeNull();
  });

  it('a later load failure replaces an action error, and a refresh then clears it', async () => {
    await act(async () => api.setActionError('Refused'));
    await act(async () => api.setLoadError('Could not load'));
    await act(async () => api.clearLoadError());
    expect(api.error).toBeNull();
  });
});
