import type { Api } from '@/lib/api';
import { currentPushState, enablePush, pushProjectId } from '@/lib/push';

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(async () => ({ data: 'ExponentPushToken[abc]' })),
  setNotificationChannelAsync: jest.fn(),
  setNotificationHandler: jest.fn(),
  AndroidImportance: { HIGH: 4 },
}));
jest.mock('expo-constants', () => {
  const extra: { value: Record<string, unknown> } = { value: { eas: { projectId: 'proj-1' } } };
  return {
    __esModule: true,
    extra,
    default: {
      get expoConfig() {
        return { extra: extra.value };
      },
    },
  };
});

const mockNotifications = jest.requireMock('expo-notifications') as Record<string, jest.Mock>;
const mockExtra = (jest.requireMock('expo-constants') as { extra: { value: Record<string, unknown> } }).extra;

const api = () => ({ get: jest.fn(), post: jest.fn(), put: jest.fn(async () => ({ success: true })), patch: jest.fn() }) as unknown as Api & { put: jest.Mock };

beforeEach(() => {
  jest.clearAllMocks();
  mockExtra.value = { eas: { projectId: 'proj-1' } };
});

it('registers the token once the person says yes', async () => {
  mockNotifications.requestPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
  const a = api();
  expect(await enablePush(a)).toBe('on');
  expect(mockNotifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'proj-1' });
  expect(a.put).toHaveBeenCalledWith('/api/mobile/push-token', { token: 'ExponentPushToken[abc]' });
});

it('sends nothing when the answer is no, and knows when it can no longer ask', async () => {
  const a = api();
  mockNotifications.requestPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  expect(await enablePush(a)).toBe('off');
  mockNotifications.requestPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
  expect(await enablePush(a)).toBe('denied');
  expect(a.put).not.toHaveBeenCalled();
});

it('never asks at a glance: currentPushState only reads, and re-registers if already allowed', async () => {
  const a = api();
  mockNotifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  expect(await currentPushState(a)).toBe('off');
  expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
  mockNotifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
  expect(await currentPushState(a)).toBe('on');
  expect(a.put).toHaveBeenCalledTimes(1);
});

it('says a build without an Expo project cannot have push, without asking', async () => {
  mockExtra.value = {};
  expect(pushProjectId()).toBeNull();
  expect(await enablePush(api())).toBe('unconfigured');
  expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
});
