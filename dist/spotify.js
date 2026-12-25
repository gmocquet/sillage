/* OAuth PKCE and Web API. Tokens stay in this tab. The pending login can be redeemed once in the same browser. */
// The project directory is part of the OAuth callback on GitHub Pages.
export const redirectURI = new URL('./', location.href || location.origin + '/').href;
const CLIENT = 'sillage.spotify.client';
const PENDING = 'sillage.spotify.login';
const SESSION = 'sillage.spotify.session';
const NAME = 'sillage.spotify.name';
const LINK = 'sillage.spotify.link';
const CONFIRM = 'sillage.spotify.confirm';
const WAITING = 'sillage.spotify.setup';
const ANSWER = 'sillage.spotify.answer';
const ACCOUNTS = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
const scopes = [
  'playlist-read-private', 'playlist-read-collaborative', 'streaming',
  'user-read-private', 'user-read-email', 'user-read-playback-state', 'user-modify-playback-state'
].join(' ');
const expired = 'Ta session Spotify a expiré. Reconnecte-toi.';
const noStorage = 'Autorise le stockage dans ton navigateur pour te connecter à Spotify.';
let generation = 0;
let refreshing;
let page;
const cooldown = new Map();

function failure(message, status = 0) {
  return Object.assign(new Error(message), { status });
}

function read(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); }
  catch { return null; }
}

function save(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); }
  catch { throw failure(noStorage); }
}

export function getClientId() {
  try { return localStorage.getItem(CLIENT) || ''; }
  catch { return ''; }
}

function shared(key) {
  try { return localStorage.getItem(key); }
  catch { return null; }
}

function dropSession() {
  generation++;
  refreshing = null;
  sessionStorage.removeItem(SESSION);
  sessionStorage.removeItem(NAME);
}

// Each tab keeps its own tokens, tied to a random link shared by all of them.
// A sign-out erases the link. Check it on every use because a frozen iOS tab
// can miss the storage event.
function currentSession() {
  const session = read(SESSION);
  if (!session || (session.link && session.link === shared(LINK))) return session;
  // Leave the pending login alone: another tab may be signing in again.
  dropSession();
  return null;
}

export function authorized() {
  const session = currentSession();
  return Boolean(session?.access && (session.refresh || session.expires > Date.now()));
}

// iOS can reopen the callback in another tab. Share only one short-lived
// login attempt. Never put its verifier or a Spotify token in a handoff URL.
function pendingLogin() {
  let pending;
  try { pending = JSON.parse(localStorage.getItem(PENDING)); } catch {}
  // Allow a callback started just before this deployment.
  pending ||= read(PENDING);
  if (!pending) return null;
  const age = Date.now() - pending.created;
  if (age >= 0 && age < 20 * 60_000 && pending.verifier && pending.id) return pending;
  clearPending();
  return null;
}

function sharedLink() {
  const link = shared(LINK) || base64url(crypto.getRandomValues(new Uint8Array(16)));
  try { localStorage.setItem(LINK, link); }
  catch { throw failure(noStorage); }
  return link;
}

// Spotify opens beside Sillage, never in its place. Call this from the tap
// itself, before any await, otherwise Safari blocks the new page. Keep its
// opener: without it the browser refuses to reuse or close the page from here.
function openPage() {
  try { page = window.open('', 'sillage-spotify'); }
  catch { page = null; }
  return page;
}

// Only Spotify can end its own browser session, on its own page.
export function endSpotifySession() {
  const url = ACCOUNTS + '/logout';
  const opened = openPage();
  if (!opened) { location.assign(url); return; }
  opened.location.replace(url);
  // The logout address answers with a redirect. The session is therefore over
  // as soon as the page belongs to Spotify and can no longer be read from here.
  const timer = setInterval(() => {
    try { if (!opened.closed) void opened.location.href; else clearInterval(timer); }
    catch {
      clearInterval(timer);
      setTimeout(() => opened.close(), 1500);
    }
  }, 300);
}

function clearPending() {
  try { localStorage.removeItem(PENDING); localStorage.removeItem(ANSWER); } catch {}
  try { sessionStorage.removeItem(PENDING); } catch {}
}

export function logout() {
  try {
    dropSession();
    clearPending();
  } catch { throw failure(noStorage); }
}

// Other projects share this origin on GitHub Pages: erase Sillage keys only.
function erase(storage) {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  for (const key of keys) if (key.startsWith('sillage.')) storage.removeItem(key);
}

// Leave nothing behind: tokens, name, Client ID and personal cues.
export function signOut() {
  logout();
  erase(sessionStorage);
  try { erase(localStorage); }
  catch { /* Blocked storage holds no data, and this tab is already signed out. */ }
}

export function forget() {
  logout();
  try { localStorage.removeItem(CLIENT); }
  catch { throw failure(noStorage); }
}

export function cachedName() {
  const name=read(NAME);
  return authorized() && typeof name === 'string' ? name : '';
}

// Retain only the public display label in this tab, never the full /me payload.
export async function profile() {
  const start=generation;
  const data=await api('/me');
  if (start !== generation || !authorized()) throw failure(expired,401);
  const name=[data?.display_name, data?.id].find(value=>typeof value==='string' && value.trim());
  if (!name) throw failure('Le profil Spotify est indisponible pour le moment.');
  save(NAME, name.trim());
  return name.trim();
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function authorize(clientId, reviewAccount = false) {
  const id = String(clientId || '').trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(id)) {
    throw failure('Le Client ID Spotify doit contenir 32 caractères, de 0 à 9 et de a à f.');
  }
  if (!globalThis.crypto?.subtle) throw failure('Ouvre cette page en HTTPS dans Safari ou Chrome.');
  const opened = openPage();
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(64)));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  // Spotify may still hold a session and would silently return the same account.
  // Without a known login in this browser, make it show which one.
  const confirm = reviewAccount || shared(CONFIRM) === '1' || !shared(LINK);
  try {
    logout();
    save(WAITING, state);
    localStorage.setItem(CLIENT, id);
    if (confirm) localStorage.setItem(CONFIRM, '1');
    localStorage.setItem(PENDING, JSON.stringify({
      state, verifier, id, created: Date.now(), beside: Boolean(opened)
    }));
  } catch {
    opened?.close();
    throw failure(noStorage);
  }
  const params = new URLSearchParams({
    response_type: 'code', client_id: id, scope: scopes, redirect_uri: redirectURI,
    state, code_challenge_method: 'S256', code_challenge: base64url(new Uint8Array(hash))
  });
  if (confirm) params.set('show_dialog', 'true');
  const url = ACCOUNTS + '/authorize?' + params;
  if (opened) opened.location.replace(url);
  else location.assign(url);
}

function answered(query) {
  return query.has('code') || query.has('error');
}

// Spotify comes back on the page opened beside Sillage. Leave the answer to the
// tab that asked. The one-time code is worthless without its pending login.
export function handOff() {
  const query = new URLSearchParams(location.search);
  const pending = pendingLogin();
  if (!answered(query) || !pending?.beside || pending.state !== query.get('state')) return false;
  try { localStorage.setItem(ANSWER, location.search); }
  catch { return false; }
  history.replaceState(null, '', redirectURI);
  return true;
}

export function loginReady() {
  const pending = pendingLogin();
  return Boolean(pending && shared(ANSWER) && read(WAITING) === pending.state);
}

// The tab that asked may be gone. Let the current one take the answer instead.
export function adoptLogin() {
  const pending = pendingLogin();
  // This page becomes Sillage: the next login has to open beside it.
  window.name = '';
  if (pending) save(WAITING, pending.state);
}

export async function finishLogin() {
  let query = new URLSearchParams(location.search);
  const pending = pendingLogin();
  if (answered(query)) history.replaceState(null, '', redirectURI);
  else if (loginReady()) query = new URLSearchParams(shared(ANSWER));
  else return false;
  if (!pending?.state || pending.state !== query.get('state') || query.getAll('state').length !== 1) {
    throw failure('Connexion expirée ou commencée dans une autre app. Relance la connexion depuis Safari et reste dans ce navigateur.');
  }
  clearPending();
  page?.close();
  if (query.get('error') === 'access_denied') throw failure('Tu as annulé la connexion à Spotify.');
  if (query.has('error') || !query.get('code')) throw failure('Connexion refusée. Vérifie ton application Spotify.');
  await exchange(pending.id, {
    grant_type: 'authorization_code', code: query.get('code'),
    redirect_uri: redirectURI, code_verifier: pending.verifier
  }, sharedLink());
  try { sessionStorage.removeItem(WAITING); } catch {}
  try { localStorage.removeItem(CONFIRM); } catch {}
  return true;
}

export function needsSetup() {
  try {return !getClientId() || sessionStorage.getItem(WAITING)!==null;}
  catch {return true;}
}

function limited(until, reason) {
  const seconds = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  const when = seconds >= 120 ? Math.ceil(seconds / 60) + ' min' : seconds + ' s';
  const prefix = reason === 'QUOTA_EXCEEDED' ? 'Quota Spotify atteint.' : 'Trop de demandes à Spotify.';
  return Object.assign(failure(prefix + ' Réessaie dans ' + when + '.', 429), { retryAfter: seconds, reason });
}

async function request(url, options) {
  const key = url.startsWith(ACCOUNTS) ? 'oauth' : 'api';
  const block = cooldown.get(key);
  if (block?.until > Date.now()) throw limited(block.until, block.reason);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  let response, raw;
  try {
    response = await fetch(url, {
      ...options, signal: controller.signal, credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer'
    });
    // Player writes acknowledge delivery. Spotify's playback state is read
    // separately, so a successful write has no JSON contract to parse.
    if (response.ok && options.method === 'PUT' && url.startsWith(API + '/me/player/')) {
      return null;
    }
    raw = (await response.text()).trim();
  } catch {
    throw failure('Spotify ne répond pas. Vérifie ta connexion et réessaie.');
  } finally { clearTimeout(timeout); }
  let data = null;
  if (raw) {
    try { data = JSON.parse(raw); }
    catch {
      if (response.ok) throw failure('Réponse Spotify illisible. Réessaie.');
    }
  }
  const status = response.status;
  if (response.ok && options.method === 'GET' && url === API + '/me/player') {
    if (status === 204) return null;
    if (status !== 200 || typeof data?.is_playing !== 'boolean') {
      throw failure('État de lecture Spotify incomplet.');
    }
  }
  if (response.ok) return data;
  if (status === 429) {
    const reason = data?.error?.reason;
    const wait = Number(response.headers.get('Retry-After')) || (reason === 'QUOTA_EXCEEDED' ? 3600 : 30);
    const until = Date.now() + Math.max(1, wait) * 1000;
    cooldown.set(key, { until, reason });
    throw limited(until, reason);
  }
  const player = url.startsWith(API + '/me/player');
  let message = 'Spotify est indisponible. Réessaie dans un instant.';
  if (status === 400) message = 'Spotify a refusé la demande. Vérifie les paramètres de lecture.';
  if (status === 401) message = expired;
  if (status === 403) message = player
    ? 'Lecture refusée. Vérifie ton abonnement Premium et les autorisations du lecteur web.'
    : 'Accès refusé. Vérifie les autorisations, les utilisateurs admis et le compte Premium de l’application.';
  if (status === 404) message = player
    ? 'Spotify ne trouve plus le lecteur de cet onglet. Reconnecte le lecteur ici.'
    : 'Playlist inaccessible. Les playlists éditoriales de Spotify ne sont pas disponibles ici.';
  if (key === 'oauth' && [400, 401, 403].includes(status)) {
    message = options.body.get('grant_type') === 'refresh_token' ? expired
      : 'Connexion impossible. Vérifie le Client ID et l’URL de retour dans Spotify puis reconnecte-toi.';
  }
  throw failure(message, status);
}

async function exchange(id, params, link) {
  const start = generation;
  let data;
  try {
    data = await request(ACCOUNTS + '/api/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, ...params })
    });
  } catch (error) {
    if (start === generation && [400, 401, 403].includes(error.status)) logout();
    throw error;
  }
  if (start !== generation) throw failure('Session Spotify fermée.');
  if (!data?.access_token) throw failure('Spotify n’a pas confirmé la connexion. Réessaie.');
  save(SESSION, {
    id, link, access: data.access_token, refresh: data.refresh_token || params.refresh_token,
    expires: Date.now() + (Number(data.expires_in) || 3600) * 1000
  });
  if (!currentSession()) throw failure('Session Spotify fermée.', 401);
  return data.access_token;
}

// Share a single refresh across SDK callbacks and API calls, including token rotation.
export async function token() {
  const session = currentSession();
  if (!session?.access) throw failure(expired, 401);
  if (session.expires > Date.now() + 60_000) return session.access;
  if (!session.refresh) {
    if (session.expires > Date.now()) return session.access;
    logout();
    throw failure(expired, 401);
  }
  if (!refreshing) {
    const start = generation;
    refreshing = exchange(session.id, {
      grant_type: 'refresh_token', refresh_token: session.refresh
    }, session.link).finally(() => { if (start === generation) refreshing = null; });
  }
  return refreshing;
}

export async function api(path, method = 'GET', body) {
  if (!path.startsWith('/') || path.startsWith('//')) throw failure('Adresse Spotify invalide.');
  const url = API + path;
  const start = generation;
  method = method.toUpperCase();
  // Never transfer a session or let Spotify default to the active device.
  if (method !== 'GET' && path.startsWith('/me/player')) {
    const target = new URL(url);
    const ids = target.searchParams.getAll('device_id');
    if (!target.pathname.startsWith('/v1/me/player/') || ids.length !== 1 || !ids[0].trim()) {
      throw failure('Commande Spotify sans lecteur local.');
    }
  }
  for (let attempt = 0; ; attempt++) {
    const access = await token();
    if (start !== generation) throw failure('Session Spotify fermée.');
    const headers = { Authorization: 'Bearer ' + access };
    const options = { method, headers };
    if (body != null) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    try {
      const result = await request(url, options);
      if (start !== generation) throw failure('Session Spotify fermée.');
      return result;
    } catch (error) {
      if (error.status !== 401 || generation !== start) throw error;
      const session = read(SESSION);
      if (session?.access === access) {
        if (attempt || !session.refresh) logout();
        else save(SESSION, { ...session, expires: 0 });
      }
      // A write might already have reached the device. Never issue it twice.
      if (attempt || method !== 'GET' || start !== generation) throw error;
    }
  }
}

async function pages(path, normalize, onProgress) {
  const result = [];
  let offset = 0;
  while (true) {
    const page = await api(path + '?limit=50&offset=' + offset);
    if (!Array.isArray(page?.items)) throw failure('Spotify n’a pas renvoyé la liste attendue.');
    page.items.forEach((value, index) => {
      const item = normalize(value, offset + index);
      if (item) result.push(item);
    });
    offset += page.items.length;
    onProgress?.(offset, page.total ?? offset);
    if (!page.next) return result;
    if (!page.items.length) throw failure('Chargement incomplet. Rouvre la playlist.');
  }
}

function cover(item) {
  return item?.images?.find(image => image?.url?.startsWith('https://'))?.url || '';
}

function itemsPath(id) {
  if (!id || !/^[a-zA-Z0-9]+$/.test(id)) throw failure('Identifiant de playlist invalide.');
  return '/playlists/' + id + '/items';
}

export function playlists() {
  return pages('/me/playlists', playlist => {
    if (!playlist?.id) return null;
    // A missing or zero summary can disagree with the actual items endpoint.
    const total = playlist.items?.total ?? playlist.tracks?.total;
    return {
      id: playlist.id, name: playlist.name || 'Sans titre', cover: cover(playlist),
      snapshot: playlist.snapshot_id,
      total: Number.isSafeInteger(total) && total > 0 ? total : null
    };
  });
}

// Read one entry, never the entire playlist, to verify an uncertain total.
export async function playlistCount(id) {
  const page = await api(itemsPath(id) + '?limit=1');
  const count = Array.isArray(page?.items) ? page.items.length : null;
  if (Number.isSafeInteger(page?.total) && page.total >= (count ?? 0)
      && (!page.next || page.total > (count ?? 0))) return page.total;
  return page?.next === null ? count : null;
}

export async function loadTracks(id, onProgress) {
  return pages(itemsPath(id), (entry, position) => {
    const track = entry?.item ?? entry?.track;
    if (!track?.id || !track.uri?.startsWith('spotify:track:') || (track.type && track.type !== 'track')
      || entry.is_local || track.is_local || track.is_playable === false || track.restrictions?.reason
      || !(track.duration_ms > 0)) return null;
    return {
      id: track.id, uri: track.uri, originalUri: track.linked_from?.uri, title: track.name || 'Sans titre',
      artist: track.artists?.map(artist => artist?.name).filter(Boolean).join(', ') || 'Artiste inconnu',
      cover: cover(track.album), duration: track.duration_ms / 1000, position
    };
  }, onProgress);
}
