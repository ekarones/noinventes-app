const { withGradleProperties } = require('expo/config-plugins');

// AGP 8 (Expo SDK 58 / RN 0.88) stopped generating `BuildConfig` for library
// modules by default. Some third-party native libs still reference their own
// BuildConfig (e.g. react-native-bluetooth-classic imports
// kjd.reactnative.bluetooth.BuildConfig), so the Android build fails with
// "cannot find symbol". This gradle property restores BuildConfig generation for
// every module, which is the documented opt-in for that AGP change.
const KEY = 'android.defaults.buildfeatures.buildconfig';

module.exports = function withAndroidBuildConfig(config) {
  return withGradleProperties(config, (cfg) => {
    const props = cfg.modResults;
    const existing = props.find((p) => p.type === 'property' && p.key === KEY);
    if (existing) {
      existing.value = 'true';
    } else {
      props.push({ type: 'property', key: KEY, value: 'true' });
    }
    return cfg;
  });
};
