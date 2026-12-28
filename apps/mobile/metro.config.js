const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
const posCore = path.resolve(__dirname, '../../packages/pos-client-core');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
  // Mobile and the Electron renderer share state-machine/idempotency/payment primitives.
  // Keep the package dependency-free so Metro never pulls desktop or Node APIs into RN.
  // Files in that package live outside apps/mobile, so make their Babel helpers resolve from
  // the Mobile dependency tree instead of walking upward to a non-existent repo node_modules.
  watchFolders: [
    posCore,
    path.resolve(__dirname, '../web/i18n'),
    path.resolve(__dirname, '../web/lib/pos'),
  ],
  resolver: {
    nodeModulesPaths: [path.resolve(__dirname, 'node_modules')],
    resolveRequest(context, name, platform) {
      // POS core uses NodeNext .js imports, but Metro reads its TypeScript sources.
      if (context.originModulePath.startsWith(path.join(posCore, 'src') + path.sep)
          && name.startsWith('./') && name.endsWith('.js')) {
        return context.resolveRequest(context, name.slice(0, -3) + '.ts', platform);
      }
      return context.resolveRequest(context, name, platform);
    },
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
