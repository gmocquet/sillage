// Built from src/playback.ts with node build.mjs
import { api, token } from './spotify.js';
const sleep = (ms)=>new Promise((resolve)=>setTimeout(resolve, ms));
const cancelled = ()=>Object.assign(new Error('Commande annulée.'), {
        cancelled: true
    });
const gesture = 'Touche « Lire ici » pour autoriser le son dans cet onglet.';
const disconnected = 'Le lecteur web est déconnecté. Réessaie dans cet onglet.';
const unplayable = 'Spotify n’arrive pas à lire ce titre dans ce navigateur.';
const unverified = 'Impossible de vérifier si ce compte joue ailleurs. Sillage a bloqué la commande. Réessaie dans un instant.';
const near = (actual, expected, sent)=>actual >= expected - 2 && actual <= expected + (Date.now() - sent) / 1000 + 2;
const tagged = (message, kind = 'retry')=>Object.assign(new Error(message), {
        kind
    });
const ms = (seconds)=>Math.max(0, Math.round(seconds * 1000));
export function sameSong(song, state) {
    if (!state || !song) return false;
    if (state.uri === song.uri || state.originalUri === song.uri || song.originalUri && (state.uri === song.originalUri || state.originalUri === song.originalUri)) return true;
    return !!(song.title && song.artist && state.title === song.title && state.artist === song.artist && state.duration && song.duration && Math.abs(state.duration - song.duration) < 2);
}
export function playBody(tracks, seconds, playlistId) {
    const first = tracks[0], position_ms = ms(seconds);
    if (playlistId && Number.isInteger(first.position) && first.position >= 0) return {
        context_uri: 'spotify:playlist:' + playlistId,
        offset: {
            position: first.position
        },
        position_ms
    };
    return {
        uris: tracks.slice(0, 100).map((s)=>s.uri),
        position_ms
    };
}
function snapshot(data) {
    const item = data?.track_window?.current_track;
    const uri = item?.uri || (item?.id ? 'spotify:track:' + item.id : null);
    if (!item || !data || !uri || !Number.isFinite(data.position)) return null;
    return {
        uri,
        originalUri: item.linked_from?.uri,
        title: item.name,
        artist: item.artists?.map((a)=>a.name).join(', '),
        duration: (item.duration_ms || data.duration || 0) / 1000,
        seconds: data.position / 1000,
        paused: data.paused,
        playing: !data.paused && !data.loading,
        loading: !!data.loading
    };
}
export class Playback {
    player = null;
    sdk = null;
    script = null;
    loading = null;
    finishSetup = null;
    epoch = 0;
    command = 0;
    interrupt = null;
    pausedAt = null;
    blocked = false;
    misses = 0;
    ignoreUntil = 0;
    update;
    stale;
    notify;
    output;
    failed;
    webId = '';
    webError = '';
    issue = '';
    busy = false;
    listening = false;
    polling = false;
    constructor(update, stale, notify, output, failed){
        this.update = update;
        this.stale = stale;
        this.notify = notify;
        this.output = output;
        this.failed = failed;
    }
    get label() {
        if (this.webError) return 'Lecteur indisponible';
        if (!this.webId) return this.loading ? 'Préparation du lecteur…' : 'Ce navigateur';
        return /Safari\//.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|Chrome|Android/.test(navigator.userAgent) ? 'Dans Safari' : 'Dans ce navigateur';
    }
    init() {
        if (this.loading) return this.loading;
        const epoch = ++this.epoch;
        const current = ()=>this.epoch === epoch;
        this.issue = this.webError = '';
        let done;
        const ready = this.loading = new Promise((resolve)=>{
            done = resolve;
        });
        const timer = setTimeout(()=>this.lose('Le lecteur met trop de temps à se connecter. Vérifie le réseau et réessaie.'), 16000);
        this.finishSetup = ()=>{
            clearTimeout(timer);
            done();
        };
        const launch = ()=>{
            if (!current() || this.sdk) return;
            try {
                this.sdk = this.player ??= this.create();
                this.sdk.connect().then((ok)=>ok, ()=>false).then((ok)=>{
                    if (!ok && current()) this.lose(disconnected);
                });
            } catch  {
                this.lose('Impossible de préparer le lecteur Spotify dans ce navigateur.');
            }
        };
        this.output(this.label);
        if (window.Spotify?.Player) launch();
        else {
            window.onSpotifyWebPlaybackSDKReady = launch;
            if (!this.script) {
                const script = this.script = document.createElement('script');
                script.src = 'https://sdk.scdn.co/spotify-player.js';
                script.async = true;
                script.onerror = ()=>{
                    script.remove();
                    this.script = null;
                    if (this.loading && !this.sdk) this.lose('Le lecteur Spotify n’a pas pu se charger. Vérifie le réseau et les bloqueurs de contenu.');
                };
                document.head.appendChild(script);
            }
        }
        return ready;
    }
    create() {
        const sdk = new window.Spotify.Player({
            name: 'Sillage V2 · Navigateur',
            volume: 0.8,
            getOAuthToken: (cb)=>{
                const epoch = this.epoch;
                token().then(cb).catch((e)=>{
                    cb('');
                    if (epoch === this.epoch && this.sdk) this.lose(e.message || 'Reconnecte ton compte Spotify.', e.status === 401 ? 'auth' : 'retry');
                });
            }
        });
        const on = (name, fn)=>sdk.addListener(name, (data)=>{
                if (this.sdk) fn(data);
            });
        on('ready', ({ device_id })=>{
            if (!device_id) return;
            if (this.webId && this.webId !== device_id) {
                this.stopSync();
                this.stale();
            }
            this.webId = device_id;
            this.finishSetup?.();
            this.output(this.label);
        });
        on('not_ready', (data)=>{
            if (data?.device_id && this.webId && data.device_id !== this.webId) return;
            this.lose(disconnected);
        });
        on('player_state_changed', (state)=>{
            if (this.pausedAt && (!state?.paused || !sameSong(this.pausedAt.song, snapshot(state)))) this.pausedAt = null;
            this.sample(state);
        });
        on('autoplay_failed', ()=>{
            this.blocked = true;
            if (this.listening && !this.interrupt) {
                this.stopSync();
                this.failed(gesture, false);
            }
        });
        on('playback_error', ()=>{
            if (this.interrupt) this.interrupt(tagged(unplayable, 'playback'));
            else if (this.listening) {
                this.stopSync();
                this.failed(unplayable, true);
            }
        });
        on('initialization_error', ()=>this.lose('Ce navigateur ne permet pas la lecture protégée. Ouvre la page directement dans Safari ou Chrome et autorise les contenus protégés.', 'drm'));
        on('account_error', ()=>this.lose('Le lecteur web nécessite un compte Spotify Premium.', 'auth'));
        on('authentication_error', ()=>this.lose('Spotify a refusé la connexion au lecteur. Reconnecte-toi.', 'auth'));
        return sdk;
    }
    lose(message, kind = 'retry') {
        this.webError = message;
        this.issue = kind;
        const wasPlaying = this.listening;
        this.interrupt?.(tagged(message, kind));
        this.release();
        this.output(this.label);
        if (wasPlaying) this.failed(message, kind === 'retry');
    }
    async ready(limit = 8000) {
        await Promise.race([
            this.init(),
            sleep(limit)
        ]);
        return !!this.webId;
    }
    async leavePlaylist() {
        const starting = !!this.interrupt, playing = this.listening, sdk = this.sdk;
        this.stopSync();
        const command = this.command;
        if (!starting) {
            if (!playing || !sdk) return;
            try {
                if (await this.verifyOutput()) await sdk.pause();
                return;
            } catch (e) {
                const { kind, cancelled: replaced } = e;
                if (replaced || kind === 'elsewhere' || command !== this.command) return;
            }
        }
        this.release();
        void this.init();
    }
    release() {
        ++this.epoch;
        ++this.command;
        const sdk = this.sdk;
        this.finishSetup?.();
        this.finishSetup = null;
        this.loading = null;
        this.sdk = null;
        this.pausedAt = null;
        this.listening = false;
        this.webId = '';
        try {
            sdk?.disconnect();
        } catch  {}
    }
    local() {
        if (!this.sdk || !this.webId) throw tagged(this.webError || disconnected, this.issue || 'retry');
        return this.sdk;
    }
    async verifyOutput() {
        const sdk = this.local(), id = this.webId, command = this.command;
        const check = ()=>{
            if (command !== this.command || sdk !== this.sdk || id !== this.webId) throw cancelled();
        };
        let state;
        try {
            state = await api('/me/player');
        } catch (error) {
            check();
            const { status } = error;
            if (status === 401 || status === 403) throw tagged('Reconnecte Spotify pour autoriser Sillage à vérifier si ce compte joue déjà sur un autre appareil.', 'auth');
            if (status === 429) throw error;
            throw tagged(unverified, 'unverified');
        }
        check();
        if (state === null) return false;
        if (typeof state?.is_playing !== 'boolean') throw tagged(unverified, 'unverified');
        const here = state.device?.id === id;
        if (state.is_playing && !here) {
            const name = state.device?.name;
            const where = typeof name === 'string' && name.trim() ? 'sur « ' + name.trim() + ' »' : 'sur un autre appareil';
            throw tagged('Ce compte joue déjà ' + where + '. Sillage laisse cette écoute continuer. Pour écouter les deux playlists en même temps, utilise un autre compte Premium.', 'elsewhere');
        }
        return here;
    }
    canResumeHere(song, at) {
        const paused = this.pausedAt;
        return !!(paused && paused.id === this.webId && Date.now() < paused.until && sameSong(song, paused.song) && Math.abs(paused.seconds - at) < 0.6);
    }
    async play(list, at, playlistId, automatic = false) {
        for (const wait of [
            0,
            600,
            1500
        ]){
            try {
                return await this.start(list[0], at, playBody(list, at, playlistId), automatic, list);
            } catch (error) {
                if (error.kind !== 'playback') throw error;
                const command = this.command;
                if (wait === 1500) {
                    void this.quiet();
                    throw error;
                }
                await sleep(wait);
                if (command !== this.command) throw cancelled();
                automatic = false;
            }
        }
        throw cancelled();
    }
    async quiet() {
        const sdk = this.sdk, id = this.webId, command = this.command;
        const same = ()=>this.command === command && this.sdk === sdk && this.webId === id;
        try {
            for (const wait of [
                0,
                500,
                1000
            ]){
                if (wait) await sleep(wait);
                if (!sdk || !same()) return;
                if (wait && (await sdk.getCurrentState())?.paused !== false) continue;
                if (!await this.verifyOutput() || !same()) return;
                await sdk.pause();
            }
        } catch  {}
    }
    resume(song, at) {
        return this.start(song, at, null, false);
    }
    async start(song, at, payload, automatic, list = [
        song
    ]) {
        if (automatic && (!this.listening || !this.webId)) throw cancelled();
        if (!this.webId || !this.sdk) {
            if (!this.loading && !this.webError) this.init();
            throw tagged(this.webError || 'Le lecteur se prépare. Touche Lecture dès qu’il est prêt.', this.issue || 'prepare');
        }
        const sdk = this.sdk, id = this.webId;
        this.stopSync();
        this.blocked = false;
        const command = this.command;
        const check = ()=>{
            if (command !== this.command || sdk !== this.sdk || id !== this.webId) throw cancelled();
        };
        let timer;
        const interrupted = new Promise((_, reject)=>{
            this.interrupt = reject;
            timer = setTimeout(()=>reject(tagged('Le lecteur ne répond pas. Relance la lecture ici.')), 15500);
        });
        let dispatched = false;
        const execute = async ()=>{
            if (!automatic) {
                try {
                    await sdk.activateElement();
                } catch  {
                    throw tagged(gesture, 'gesture');
                }
                check();
            }
            await this.verifyOutput();
            check();
            if (!automatic) {
                try {
                    const session = navigator.audioSession;
                    if (session && session.type === 'auto') session.type = 'playback';
                } catch  {}
            }
            let sent = Date.now();
            const path = '/me/player/play?device_id=' + encodeURIComponent(id);
            let recovered = false;
            const retryLocal = async ()=>{
                check();
                recovered = true;
                let unknown;
                for (const wait of [
                    350,
                    700,
                    1400,
                    2400
                ]){
                    await sleep(wait);
                    check();
                    await this.verifyOutput();
                    check();
                    try {
                        sent = Date.now();
                        await api(path, 'PUT', playBody(list, at));
                        check();
                        return;
                    } catch (e) {
                        check();
                        if (e.status !== 404) throw e;
                        unknown = e;
                    }
                }
                this.release();
                this.output(this.label);
                throw unknown;
            };
            dispatched = true;
            if (payload) {
                try {
                    await api(path, 'PUT', payload);
                } catch (e) {
                    check();
                    if (e.status !== 404 || automatic) throw e;
                    await retryLocal();
                }
                check();
            } else {
                try {
                    await sdk.resume();
                } catch  {
                    check();
                    throw tagged(gesture, 'gesture');
                }
                check();
            }
            let previous = null, paused = 0, matched = false, moving = false;
            let triedResume = false, triesWithoutState = 0, corrected = false;
            const requestGesture = ()=>{
                this.pausedAt = {
                    id,
                    song,
                    seconds: at,
                    until: Date.now() + 60000
                };
                return tagged(gesture, 'gesture');
            };
            for (const wait of [
                100,
                160,
                240,
                360,
                540,
                700,
                400,
                480,
                640,
                950,
                1250,
                1700
            ]){
                await sleep(wait);
                check();
                const data = await sdk.getCurrentState();
                check();
                const state = snapshot(data);
                if (!data && !matched && !recovered && payload && !automatic && !this.blocked) {
                    if (++triesWithoutState >= 5) {
                        await retryLocal();
                        triesWithoutState = 0;
                    }
                } else triesWithoutState = 0;
                if (!state || state.loading || !sameSong(song, state)) {
                    previous = null;
                    paused = 0;
                    continue;
                }
                matched = true;
                if (!near(state.seconds, at, sent)) {
                    if (!corrected && payload && Date.now() - sent >= 450) {
                        corrected = true;
                        await this.verifyOutput();
                        check();
                        await sdk.seek(ms(at));
                        check();
                        sent = Date.now();
                    }
                    previous = null;
                    paused = 0;
                    continue;
                }
                if (state.paused) {
                    previous = null;
                    if (this.blocked) throw requestGesture();
                    if (++paused < 2) continue;
                    if (triedResume || !payload) throw requestGesture();
                    triedResume = true;
                    paused = 0;
                    await this.verifyOutput();
                    check();
                    try {
                        await sdk.resume();
                    } catch  {
                        check();
                        throw requestGesture();
                    }
                    check();
                    continue;
                }
                paused = 0;
                moving = true;
                if (previous !== null && state.seconds > previous + .04) return state.seconds;
                previous = state.seconds;
            }
            if (this.blocked) throw tagged(gesture, 'gesture');
            if (!matched) throw tagged('Le lecteur web n’a pas confirmé le titre demandé.');
            throw tagged(moving ? 'La lecture reste bloquée dans cet onglet.' : 'Le lecteur n’a pas atteint le point de départ demandé.');
        };
        try {
            const seconds = await Promise.race([
                interrupted,
                execute()
            ]);
            check();
            this.listening = true;
            this.misses = 0;
            this.ignoreUntil = Date.now() + 200;
            return seconds;
        } catch (error) {
            if (this.command === command) {
                this.command++;
                this.listening = false;
                const { kind, status } = error;
                if (dispatched && this.sdk === sdk && !this.pausedAt && !this.blocked && kind !== 'elsewhere' && kind !== 'unverified' && kind !== 'auth' && kind !== 'playback' && status !== 429) void this.quiet();
            }
            throw error;
        } finally{
            clearTimeout(timer);
            if (this.command === command || this.command === command + 1) this.interrupt = null;
        }
    }
    async pause() {
        await this.verifyOutput();
        await this.local().pause();
        this.ignoreUntil = Date.now() + 350;
    }
    async seek(at, song) {
        const sdk = this.local(), command = ++this.command;
        await this.verifyOutput();
        if (command !== this.command || this.sdk !== sdk) throw cancelled();
        await sdk.seek(ms(at));
        this.ignoreUntil = Date.now() + 450;
        if (!song) return at;
        const sent = Date.now();
        let last = null, seen = false;
        for (const wait of [
            160,
            270,
            480,
            620
        ]){
            await sleep(wait);
            if (command !== this.command || this.sdk !== sdk) throw cancelled();
            const sample = snapshot(await sdk.getCurrentState());
            if (command !== this.command || this.sdk !== sdk) throw cancelled();
            if (!sample || sample.loading) continue;
            seen = true;
            if (!sameSong(song, sample) || !sample.playing || !near(sample.seconds, at, sent)) {
                last = null;
                continue;
            }
            if (last !== null && sample.seconds > last + .04) return sample.seconds;
            last = sample.seconds;
        }
        return seen ? null : undefined;
    }
    async repeat(enabled) {
        await this.verifyOutput();
        await api('/me/player/repeat?state=' + (enabled ? 'track' : 'off') + '&device_id=' + encodeURIComponent(this.webId), 'PUT');
    }
    sample(data) {
        if (!this.listening || this.busy || Date.now() < this.ignoreUntil) return;
        const state = snapshot(data);
        if (!state) {
            if (++this.misses >= 2) {
                this.stopSync();
                this.stale();
            }
            return;
        }
        this.misses = 0;
        this.update(state);
    }
    async poll() {
        if (!this.listening || this.polling || this.busy || Date.now() < this.ignoreUntil) return;
        const command = this.command;
        this.polling = true;
        try {
            const state = await this.local().getCurrentState();
            if (command === this.command) this.sample(state);
        } catch  {
            if (command === this.command) {
                this.stopSync();
                this.stale();
                this.notify(disconnected);
            }
        } finally{
            this.polling = false;
        }
    }
    stopSync() {
        this.interrupt?.(cancelled());
        this.interrupt = null;
        this.pausedAt = null;
        this.command++;
        this.listening = false;
    }
    destroy() {
        this.stopSync();
        this.release();
        this.webError = this.issue = '';
        this.output(this.label);
    }
}
