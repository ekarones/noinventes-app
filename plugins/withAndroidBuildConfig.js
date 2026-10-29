const { withProjectBuildGradle } = require('expo/config-plugins');

// AGP 9 (Expo SDK 58 / RN 0.88) stopped generating `BuildConfig` for library
// modules by default AND removed the global `android.defaults.buildfeatures.
// buildconfig` opt-in. Some third-party native libs still reference their own
// BuildConfig (e.g. react-native-bluetooth-classic imports
// kjd.reactnative.bluetooth.BuildConfig), so the build fails with
// "cannot find symbol". Re-enable it per-module by forcing buildConfig on every
// Android subproject from the root build.gradle.
const MARKER = '// expo-config-plugin: force-buildconfig';
const SNIPPET = `
${MARKER}
subprojects { subproject ->
    afterEvaluate {
        if (subproject.plugins.hasPlugin("com.android.library") || subproject.plugins.hasPlugin("com.android.application")) {
            subproject.android {
                buildFeatures {
                    buildConfig true
                }
            }
        }
    }
}
`;

module.exports = function withAndroidBuildConfig(config) {
  return withProjectBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') return cfg;
    if (!cfg.modResults.contents.includes(MARKER)) {
      cfg.modResults.contents += `\n${SNIPPET}`;
    }
    return cfg;
  });
};
