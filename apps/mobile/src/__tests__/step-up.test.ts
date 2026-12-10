/**
 * MOB-28: step-up. The app asks for a challenge for this action on this
 * target, has the phone confirm with the person's own passkey (named in the
 * challenge, user verification required), sends the answer, and only then
 * runs the action. Backing out does nothing.
 */
import { stepUp, withStepUp } from '@/lib/step-up';

const mockGet = jest.fn();
jest.mock('react-native-passkey', () => ({ Passkey: { isSupported: () => true, get: (...a: unknown[]) => mockGet(...a) } }), { virtual: true });
jest.mock('@/lib/config', () => ({ rpId: () => 'campaign-sites.com' }));

const challenge = {
  options: { challenge: 'c1', rpId: 'campaign-sites.com', allowCredentials: [{ id: 'cred1', type: 'public-key', transports: ['internal'] }] },
  challengeToken: 't1',
};

function fakeApi() {
  return { get: jest.fn(async () => challenge), post: jest.fn(async () => ({ until: 'later' })) };
}

beforeEach(() => mockGet.mockReset());

it('asks for this action on this target, confirms with the named passkey, and sends the answer', async () => {
  mockGet.mockResolvedValue({ id: 'cred1' });
  const api = fakeApi();
  expect(await stepUp(api as never, 'suspend_user', 'u 9')).toBe(true);
  expect(api.get).toHaveBeenCalledWith('/api/mobile/admin/step-up?action=suspend_user&target=u%209');
  expect(mockGet).toHaveBeenCalledWith(
    expect.objectContaining({ challenge: 'c1', userVerification: 'required', allowCredentials: [{ id: 'cred1', type: 'public-key' }] }),
  );
  expect(api.post).toHaveBeenCalledWith('/api/mobile/admin/step-up', { challengeToken: 't1', response: { id: 'cred1' } });
});

it('runs the action only after the confirmation', async () => {
  mockGet.mockResolvedValue({ id: 'cred1' });
  const api = fakeApi();
  const order: string[] = [];
  api.post.mockImplementation(async () => (order.push('confirmed'), { until: 'later' }));
  const result = await withStepUp(api as never, 'archive_website', 'w1', async () => (order.push('archived'), 'done'));
  expect(result).toBe('done');
  expect(order).toEqual(['confirmed', 'archived']);
});

it('backing out does nothing', async () => {
  mockGet.mockRejectedValue({ error: 'UserCancelled' });
  const api = fakeApi();
  const run = jest.fn();
  expect(await withStepUp(api as never, 'suspend_user', 'u9', run)).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it('a failed confirmation stops the action', async () => {
  mockGet.mockResolvedValue({ id: 'cred1' });
  const api = fakeApi();
  api.post.mockRejectedValue(new Error('The passkey didn’t confirm it’s you. Try again.'));
  const run = jest.fn();
  await expect(withStepUp(api as never, 'suspend_user', 'u9', run)).rejects.toThrow('confirm');
  expect(run).not.toHaveBeenCalled();
});
