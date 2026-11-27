// Expo configures Metro for the pnpm workspace by itself (shared/ is watched and resolved).
// One copy of React and TanStack Query: shared/ declares them as peers, but its own dev copies (for type-checking) would
// otherwise be picked for files under shared/, giving two Reacts.
const { getDefaultConfig } = require('expo/metro-config')
const path = require('path')

const config = getDefaultConfig(__dirname)
const singletons = ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', '@tanstack/react-query']
const upstream = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest
  if (singletons.includes(moduleName)) {
    return resolve({ ...context, originModulePath: path.join(__dirname, 'index.js') }, moduleName, platform)
  }
  return resolve(context, moduleName, platform)
}
module.exports = config
