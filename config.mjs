// The only place that turns the environment into the configuration of the site.
export function configModule(env) {
  const id = (env.SPOTIFY_CLIENT_ID ?? '').trim().toLowerCase()
  // Without the variable, only the demo works. A deployment always sets it.
  if ('SPOTIFY_CLIENT_ID' in env && !/^[a-f0-9]{32}$/.test(id)) {
    throw new Error('SPOTIFY_CLIENT_ID is missing or is not a 32-character Spotify Client ID.')
  }
  return `export const clientId = '${id}'\n`
}
