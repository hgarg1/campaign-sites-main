/**
 * MOB-23: the Android activity keeps its state when its window changes
 * (rotation, split screen, a free-form window resized, a foldable unfolded):
 * those changes are handled by the app (React Native re-lays out), not by
 * restarting the screen and losing what was on it. And it says so: it is
 * resizable, for split screen and free-form windows.
 *
 * Plain JavaScript: app.config.ts loads it as it is.
 */
const { withAndroidManifest } = require('expo/config-plugins');

/** The configuration changes a window change brings. */
const WINDOW_CHANGES = ['orientation', 'screenSize', 'smallestScreenSize', 'screenLayout', 'keyboard', 'keyboardHidden', 'uiMode'];

/** Adds the window changes to the main activity's configChanges, keeping any already there. */
function handleWindowChanges(manifest) {
  for (const app of manifest.manifest.application ?? []) {
    for (const activity of app.activity ?? []) {
      if (activity.$['android:name'] !== '.MainActivity') continue;
      const have = (activity.$['android:configChanges'] ?? '').split('|').filter(Boolean);
      activity.$['android:configChanges'] = [...new Set([...have, ...WINDOW_CHANGES])].join('|');
      activity.$['android:resizeableActivity'] = 'true';
    }
  }
  return manifest;
}

const withResizableWindows = (config) =>
  withAndroidManifest(config, (mod) => {
    mod.modResults = handleWindowChanges(mod.modResults);
    return mod;
  });

module.exports = withResizableWindows;
module.exports.handleWindowChanges = handleWindowChanges;
module.exports.WINDOW_CHANGES = WINDOW_CHANGES;
