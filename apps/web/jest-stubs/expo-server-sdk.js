/**
 * expo-server-sdk ships ESM only, so jest loads this CommonJS stand-in. The
 * token check and chunking behave like the real ones; nothing is ever sent:
 * tests that push give lib/push a fake client (setExpoClientForTests).
 */
class Expo {
  static isExpoPushToken(token) {
    return (
      typeof token === 'string' &&
      (((token.startsWith('ExponentPushToken[') || token.startsWith('ExpoPushToken[')) && token.endsWith(']')) ||
        /^[a-z\d]{8}-[a-z\d]{4}-[a-z\d]{4}-[a-z\d]{4}-[a-z\d]{12}$/i.test(token))
    );
  }
  chunkPushNotifications(messages) {
    const chunks = [];
    for (let i = 0; i < messages.length; i += 100) chunks.push(messages.slice(i, i + 100));
    return chunks;
  }
  chunkPushNotificationReceiptIds(ids) {
    const chunks = [];
    for (let i = 0; i < ids.length; i += 300) chunks.push(ids.slice(i, i + 300));
    return chunks;
  }
  async sendPushNotificationsAsync() {
    throw new Error('expo-server-sdk is not available in unit tests; use setExpoClientForTests');
  }
  async getPushNotificationReceiptsAsync() {
    throw new Error('expo-server-sdk is not available in unit tests; use setExpoClientForTests');
  }
}
module.exports = { Expo };
