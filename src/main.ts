import { mount } from 'svelte';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { createHaptics } from './core/system/haptics';
import { createEnvironment } from './core/system/environment-live';
import { createExtensions, bindCoreEvents } from './core/runtime';
import { registerProviders } from './core/providers/providers';
import { registerBuiltInUi } from './ui/extensions';
import { createImports } from './core/importing/import-engine';
import { createSoundCloud } from './core/providers/services/soundcloud';
import { createCharts } from './core/library/charts';
import { createArtistProfiles } from './core/library/artists';
import { createRecommendations } from './core/library/recommendations';
import { createStats } from './core/library/stats';
import { createTrims, playedView } from './core/library/trims';
import { createOwnLyrics } from './core/lyrics/own';
import { publishLyrics } from './core/lyrics/publish';
import { solveChallenge } from './platform/network/proof';
import { touchesCut } from './core/audio/cuts';
import { createCredits } from './core/library/credits';
import { createDiscover } from './core/library/discover';
import { createShareLinks, exportTags } from './core/importing/share';
import { createLyricsTools } from './core/lyrics/lyrics-tools';
import { registerLyrics } from './core/lyrics/lyrics';
import { createIntros } from './core/lyrics/intro';
import { ImportFailure } from './core/importing/imports';
import { parseMusicLink } from './core/providers/links';
import { Capacitor } from '@capacitor/core';
import { App as NativeApp } from '@capacitor/app';
import { bindNativeInsets, configureViewport, SystemUi } from './platform/system/system-ui';
import { createFiles } from './platform/storage/files';
import { createHttp } from './platform/network/http';
import { createAudioEngine, NativeAudio } from './platform/audio/audio-engine';
import { PlaybackFailure } from './core/audio/audio-engine';
import { createWaveforms } from './platform/audio/waveforms';
import { bindMediaSession } from './platform/audio/media-session';
import { translate } from './ui/i18n';
import App from './ui/App.svelte';
import { applyAppearance, createAppearanceLoader } from './ui/appearance/loader';
import './ui/appearance/tokens.css';
import './ui/appearance/motion/effects.css';
import { defaultSettings, settingsSchema } from './ui/settings/schema';
import { createSync } from './core/sync/engine';
import { peerTransport } from './platform/sync/sync-transport';
import { combinedTransport, relayTransport } from './platform/sync/relay-transport';
import { createLibrary } from './core/library/library';
import { traceHttp } from './core/diagnostics/http-trace';
import { createPlayer } from './core/playback/player';
import { createDj } from './core/dj/dj';
import { createStreamLinks } from './core/playback/stream-links';
import { applyNativeDebugSettings, initializeAppSettings, readLegacyReleaseChannel } from './platform/system/app-settings';
import type { AppApi } from './core/api';
import type { Track } from './core/types';
import { createUpdates } from './core/updates/updates';
import { createUpdateInstaller } from './platform/system/updates';
import { APP_VERSION, APP_VERSION_CODE } from './core/updates/version';
import { createStorage } from './platform/storage/storage';
import { desktop } from './platform/system/desktop';
import { createAudioSettings } from './core/audio/audio-settings';
import { createOffline } from './core/library/offline';
import { createOfflinePort, offlineSource } from './platform/storage/offline';
import { createPlaybackPower } from './platform/audio/playback-power';
import { accountPorts } from './platform/network/accounts';
import { createYandexAccount } from './core/providers/accounts';
import { createYandex } from './core/providers/services/yandex';
import { createYouTube } from './core/providers/services/youtube';
import { createApple, createDeezer, createSpotify } from './core/providers/catalogues';
import type { MusicService } from './core/providers/music-service';
import { createLinkSearch } from './core/providers/link-search';
import { matchTrack } from './core/importing/matching';
import { NO_FIT } from './core/lyrics/fit';

// Finish evaluating the entry before optional chunks import its shared modules.
async function start() {
  configureViewport();
  // Text drawn before this font is ready can keep empty boxes instead of emoji.
  const emoji = desktop && document.fonts.load("1em 'Noto Color Emoji'", '🎵').catch(() => {});
  /** 'android', 'desktop' or 'web' (browser preview while developing the UI). */
  const PLATFORM = desktop ? 'desktop' : Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web';
  const legacyChannel = readLegacyReleaseChannel();
  const storage = await createStorage();
  const settings = await initializeAppSettings(defaultSettings, storage, legacyChannel);
  const debug = settings.getSnapshot().debugTools === true ? await (await import('./debug/runtime')).loadDebugTools() : undefined;
  const diagnostics = debug?.createDiagnostics({ storage, version: APP_VERSION, platform: PLATFORM, native: Capacitor.isNativePlatform() ? () => NativeAudio.getDiagnostics() : undefined });
  const network = diagnostics ? traceHttp(createHttp(), diagnostics) : createHttp();
  const extensions = createExtensions(diagnostics), files = createFiles();
  // The lyrics provider order lives in settings; a change drops remembered answers.
  { let order = String(settings.getSnapshot().lyricsOrder ?? ''); extensions.lyrics.setOrder(() => String(settings.getSnapshot().lyricsOrder ?? '')); settings.subscribe(values => { const next = String(values.lyricsOrder ?? ''); if (next !== order) { order = next; extensions.lyrics.orderChanged(); } }); }
  applyAppearance(createAppearanceLoader().resolve(settings.getSnapshot()));
  const haptics = createHaptics({ selectionStart: () => Haptics.selectionStart(), selectionChanged: () => Haptics.selectionChanged(), selectionEnd: () => Haptics.selectionEnd(), impact: strength => Haptics.impact({ style: strength === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light }), tick: Capacitor.isNativePlatform() ? () => SystemUi.tick() : undefined }, () => settings.getSnapshot().haptics !== false, Capacitor.isNativePlatform());
  let api: AppApi, unregisterProviders: () => void, flush = () => {}, disposePlatform = () => {};
  // Explicit fixtures exist only in development. Production eliminates this branch.
  if (import.meta.env.DEV && new URLSearchParams(location.search).get('demo') === '1') {
    const [libraryModule, playerModule, environmentModule, importsModule, providersModule, lyricsModule] = await Promise.all([import('./mock/library'), import('./mock/player'), import('./mock/environment'), import('./mock/imports'), import('./mock/providers'), import('./mock/lyrics')]);
    const environment = environmentModule.createEnvironment(new URLSearchParams(location.search).get('scenario') ?? 'normal', navigator.onLine);
    const library = libraryModule.createLibrary(storage, environment), player = playerModule.createPlayer(library, storage, environment, settings), imports = importsModule.createImports(library, environment, storage);
    unregisterProviders = providersModule.registerBuiltInProviders(extensions, library, lyricsModule.mockLyrics, imports, environment);
    const ownLyrics = createOwnLyrics(storage, id => void extensions.lyrics.refresh(id));
    extensions.lyrics.own = ownLyrics.get;
    api = { ownLyrics, audioSettings: createAudioSettings(storage), trims: createTrims(library, storage), library, player, imports, environment, settings, files, haptics, extensions, search: { search: extensions.sources.search.bind(extensions.sources), getRecent: library.getRecent, remember: library.remember, clearRecent: library.clearRecent }, lyrics: { getLyrics: extensions.lyrics.find.bind(extensions.lyrics), onUpdate: extensions.lyrics.onUpdate.bind(extensions.lyrics) } };
  } else {
    const environment = createEnvironment(navigator.onLine), library = createLibrary(storage), http = network, sc = createSoundCloud(http, storage, diagnostics);
    const ports = accountPorts(), account = createYandexAccount(http, ports.secrets, ports.open), ya = createYandex(http, account.getToken), youtube = createYouTube(http);
    // The Yandex sign-in state explains "auth" failures and missing Yandex lyrics in reports.
    if (diagnostics) { let last = ''; const note = (value: ReturnType<typeof account.api.getSnapshot>) => { const key = `${value.phase}:${'error' in value && value.error ? (value.error as { kind?: string }).kind ?? 'error' : ''}`; if (key !== last) { last = key; diagnostics.record('account', 'yandex', { phase: value.phase, error: key.split(':')[1] || null }); } }; note(account.api.getSnapshot()); account.api.subscribe(note); }
    const services: readonly MusicService[] = [{ id: 'sc', inspect: sc.inspect, collection: sc.collection, searchPlaylists: sc.searchPlaylists,
      async getTrack(id, signal) { const track = await sc.getTrack(id, signal); if (!track) throw new ImportFailure('not_found'); return track; },
      async search(query, signal) { const tracks = await sc.search(query, signal); return { tracks, artists: [...new Map(tracks.map(track => [track.artist.id, track.artist])).values()], playlists: [] }; },
      async stream(track, signal, load) { const source = track.sources.find(source => source.kind === 'sc'); if (!source) return null; const uri = await sc.stream(track, signal, load); return uri ? { uri, source } : null; },
    }, { id: 'ya', ...ya }, youtube.youtube, youtube.music, createApple(http), createDeezer(http), createSpotify(http)];
    const service = (id: string) => { const found = services.find(value => value.id === id); if (!found) throw new ImportFailure('invalid_link'); return found; };
    const imports = createImports(library, environment, {
      async resolveLink(link, signal) { if (link.source !== 'sc' || link.kind !== 'short') return link; const data = await sc.resolve(link.url, signal); const resolved = data.permalink_url && parseMusicLink(data.permalink_url); if (!resolved) throw new ImportFailure('not_found'); return resolved; },
      getTrack: (link, signal) => link.source === 'sc' ? sc.fromLink(link, signal) : service(link.source).getTrack(link.id, signal), getCollection: (link, signal) => extensions.imports.load(link, signal),
      inspect: (source, link, signal) => extensions.imports.inspect(source, link, signal),
      async authorize(source) { if (source !== 'ya') throw new ImportFailure('auth'); await account.api.login(); const profile = await ya.account(); await account.identify(profile.uid, profile.name); },
      async find(original, signal) {
        const query = `${original.artist} ${original.title}`, found = await sc.search(query, signal);
        if (matchTrack(original, found.map(track => ({ id: track.id, title: track.title, artist: track.artist.name, duration: track.duration }))).kind === 'confident') return found;
        // Much of what labels publish is not on SoundCloud.
        return [...found, ...await youtube.music.search!(query, signal).then(result => result.tracks, () => [])];
      },
    }, storage);
    const unregisterCoreProviders = registerProviders(extensions, library, imports, services, http);
    if (storage) extensions.sources.remember(storage);
    const credits = createCredits(storage);
    const unregisterLyrics = registerLyrics(extensions, library, http, { lyrics: ya.lyrics, search: ya.search, signedIn: async () => !!(await account.getToken().catch(() => undefined)) }, storage, credits.learn, sc.search);
    unregisterProviders = () => { unregisterLyrics(); unregisterCoreProviders(); };
    const localWaves = createWaveforms(library, diagnostics);
    let cacheLimit = 0;
    const applyCacheLimit = () => { const bytes = Number(settings.getSnapshot().waveCacheLimit ?? 32) * 1024 * 1024; if (bytes === cacheLimit) return; if (desktop) { cacheLimit = bytes; void desktop.waves.setLimit(bytes).catch(() => {}); } else if (Capacitor.isNativePlatform()) { cacheLimit = bytes; void SystemUi.setWaveCacheLimit({ bytes }).catch(() => {}); } };
    applyCacheLimit();
    const unsubscribeCache = settings.subscribe(applyCacheLimit);
    disposePlatform = () => { unsubscribeCache(); localWaves.dispose(); };
    library.getWaveform = (id, signal) => { const source = library.getTrack(id)?.sources.find(source => source.kind === 'sc'); return source ? sc.waveform(`sc-${source.externalId}`, signal).catch(() => null).then(wave => wave ?? localWaves.get(id, signal)) : localWaves.get(id, signal); };
    library.getLoudness = id => localWaves.loudness(id);
    library.subscribeWaveform = localWaves.subscribe; library.setWaveformTargets = localWaves.setTargets; library.getRhythm = localWaves.rhythm;
    const links = createStreamLinks({ stored: offlineSource, online: () => environment.getSnapshot().online, diagnostics,
      async resolve(track, signal, load) { const result = await extensions.sources.resolve(track, signal, load); if (!result.uri) throw new PlaybackFailure(result.reason ?? 'unavailable', result.message ?? 'No playable full stream', result.status, result.code); return { uri: result.uri, headers: result.headers, provider: result.source?.kind }; } });
    // Desktop: the waveform of a streamed track is decoded from the same address the player uses
    // (Android reads it from the playback cache, which registers it the same way).
    const playbackResolve: typeof links.take = desktop ? async (track, signal, load) => { const value = await links.take(track, signal, load); const stream = typeof value === 'string' ? { uri: value } : value; if (/^https:/.test(stream.uri)) void desktop!.waves.register(track.id, stream.uri, stream.headers, stream.provider).catch(() => {}); return value; } : links.take;
    const audio = createAudioEngine(playbackResolve, { diagnostics, errorText: reason => translate(String(settings.getSnapshot().language), `player.error.${reason}`),
      // Android: the playback service continues the queue by itself while this WebView is frozen in the background.
      soundCloudClient: () => sc.clientId(), peekStream: links.peek });
    if (Capacitor.isNativePlatform()) {
      let pending = Promise.resolve();
      const drain = () => {
        pending = pending.then(async () => {
          const values = await NativeAudio.pendingLikes();
          const applied: Record<string,string> = {};
          for (const [id, token] of Object.entries(values)) {
            const track = library.getTrack(id);
            if (!track) continue;
            const liked = token.startsWith('1:');
            if (track.liked !== liked) library.setLiked(id, liked);
            applied[id] = token;
          }
          if (Object.keys(applied).length && storage) {
            library.flush(); await storage.flush?.(['ss_library_v2']);
            await NativeAudio.acknowledgeLikes(applied);
          }
        }).catch(() => {});
      };
      const handle = NativeAudio.addListener('likesChanged', drain);
      void handle.then(drain); document.addEventListener('visibilitychange', drain);
      const previousDispose = disposePlatform;
      disposePlatform = () => { previousDispose(); document.removeEventListener('visibilitychange', drain); void handle.then(subscription => subscription.remove()); };
    }
    const audioSettings = createAudioSettings(storage);
    const trims = createTrims(library, storage);
    const ownLyrics = createOwnLyrics(storage, id => void extensions.lyrics.refresh(id));
    extensions.lyrics.own = ownLyrics.get;
    const dj = desktop?.dj && createDj({ port: desktop.dj, trimmed: (id, from, to) => touchesCut(trims.get(id), from, to), library, settings, diagnostics, lyrics: id => extensions.lyrics.find(id, undefined, { preload: true }) });
    const intros = createIntros({ lyrics: extensions.lyrics, enabled: () => settings.getSnapshot().skipIntro === true, fit: text => api.lyricsTools?.fit(text) ?? NO_FIT, cuts: trims.get });
    const player = createPlayer(library, settings, audio, storage, diagnostics, audioSettings, dj, trims, intros.at);
    dj?.attach(player);
    const resolvedSource = new Map<string, string>();
    extensions.events.on('source:resolve', result => { if (result.outcome !== 'selected') return; resolvedSource.delete(result.trackId); resolvedSource.set(result.trackId, result.provider); if (resolvedSource.size > 300) resolvedSource.delete(resolvedSource.keys().next().value!); });
    const stats = createStats({ ...playedView(library, player, trims), storage, diagnostics, device: desktop ? 'desktop' : PLATFORM === 'android' ? 'phone' : 'web', sourceOf: id => resolvedSource.get(id) });
    // Before anything is on the screen. The library is written whole on every like, so what nobody needs costs a lot.
    const pruned = library.prune!([...player.getSnapshot().queue.map(item => item.trackId), ...Object.keys(trims.getSnapshot()), ...ownLyrics.ids(), ...stats.taste().keys()]);
    if (pruned) diagnostics?.record('library', 'pruned', { count: pruned, left: library.getSnapshot().tracks.length });
    const recommendations = createRecommendations({ http, library, storage, taste: stats.taste, named: credits.get, related: sc.related, radio: youtube.radio, searchMusic: (query, signal) => youtube.music.search!(query, signal).then(result => result.tracks) });
    createDiscover({ player, library, settings, recommendations, heard: stats.taste, diagnostics });
    // Look ahead: once the current track is playing, resolve links for the track after next and the previous one.
    let lookahead: ReturnType<typeof setTimeout> | undefined, lookaheadTrack: string | null = null;
    player.subscribe(state => {
      if (state.trackId === lookaheadTrack || state.resolving || !state.playing) return; lookaheadTrack = state.trackId; clearTimeout(lookahead);
      // Lyrics of the playing track are looked up right away, so the lyrics screen opens filled.
      const playing = state.trackId; if (playing) setTimeout(() => { if (player.getSnapshot().trackId === playing && environment.getSnapshot().online) { intros.look(playing); const next = settings.getSnapshot().skipIntro === true ? player.adjacentTrackId?.(1) : undefined; if (next && !intros.has(next)) intros.look(next); } }, 600);
      lookahead = setTimeout(() => { for (const offset of [2, -1]) { const id = state.queue[state.currentIndex + offset]?.trackId, track = id ? library.getTrack(id) : undefined; if (track) links.prepare(track); }
        // Android may freeze this page with the screen off, and its playback service finds only SoundCloud tracks by itself.
        if (PLATFORM === 'android') for (const offset of [3, 4, 5]) { const id = state.queue[state.currentIndex + offset]?.trackId, track = id ? library.getTrack(id) : undefined; if (track && !track.sources.some(source => source.kind === 'sc')) links.prepare(track); }
      }, 5000);
    });
    api = { shareLinks: createShareLinks(http, services), async exportTrack(track, send) {
      if (track.playbackHint === 'protected' || track.playbackHint === 'preview') throw Error('Full track unavailable');
      const value = await links.take(track, undefined, 'export');
      const opts = { ...(typeof value === 'string' ? { uri: value } : value), id: track.id, tags: exportTags(track), artwork: track.artwork.url, format: String(settings.getSnapshot().exportFormat ?? 'original'), send };
      if (desktop) return desktop.files.exportTrack(opts);
      if (Capacitor.isNativePlatform()) return SystemUi.exportTrack(opts);
      throw Error('Unsupported platform');
    }, clearLyricsCache() { unregisterLyrics.clear(); api.lyricsTools?.clear(); }, ownLyrics, publishLyrics: (track, lines, signal) => publishLyrics(http, solveChallenge, track, lines, signal), stats, trims, ...(dj ? { dj } : {}), account: account.api, ...(ports.encrypted ? { accountEncrypted: ports.encrypted } : {}), audioSettings, library, player, imports, environment, settings, files, haptics, extensions, charts: createCharts(http, sc, library, storage), artists: createArtistProfiles({ http, library, searchMusic: (query, signal) => youtube.music.search!(query, signal).then(result => result.tracks) }), recommendations, capabilities: { downloads: false, soundProcessing: Capacitor.isNativePlatform() || !!desktop }, search: { search: createLinkSearch(extensions.sources, imports, extensions.imports, library), getRecent: library.getRecent, remember: library.remember, clearRecent: library.clearRecent }, lyrics: { getLyrics: extensions.lyrics.find.bind(extensions.lyrics), onUpdate: extensions.lyrics.onUpdate.bind(extensions.lyrics) } };
    let appleCovers: Promise<import('./core/providers/covers/live-covers').LiveCoversApi> | undefined;
    let yandexCovers: Promise<import('./core/providers/covers/live-covers').LiveCoversApi> | undefined;
    api.liveCovers = {
      async find(track, signal) {
        if (/^(blob:|data:)/.test(track.artwork.url ?? '')) return undefined;
        if (settings.getSnapshot().liveCoversYandex === true && account.api.getSnapshot().phase === 'connected') {
          yandexCovers ??= ya.loadLiveCovers();
          const covers = await yandexCovers;
          signal?.throwIfAborted();
          const video = await covers.find(track, signal);
          if (video) return video;
        }
        if (settings.getSnapshot().liveCovers !== true || signal?.aborted) return undefined;
        appleCovers ??= import('./core/providers/covers/live-covers').then(module => module.createLiveCovers(http, { storage }));
        const covers = await appleCovers;
        signal?.throwIfAborted();
        return covers.find(track, signal);
      },
    };
    const offlinePort = createOfflinePort(); if (offlinePort) { api.offline = createOffline(library, settings, offlinePort, async track => { const result = await extensions.sources.resolve(track, undefined, 'download'); if (!result.uri) throw new PlaybackFailure(result.reason ?? 'unavailable', 'No downloadable full stream'); return { uri: result.uri, headers: result.headers, provider: result.source?.kind }; }, diagnostics, { storage, online: { get: () => environment.getSnapshot().online, subscribe: listener => { let last = environment.getSnapshot().online; return environment.subscribe(state => { if (state.online !== last) { last = state.online; listener(last); } }); } } }); api.capabilities!.downloads = true; }
    const useVersion = (id: string, version: Track, at?: number) => {
      if (!library.getTrack(id)) throw Error('Unknown track');
      links.forget(id); extensions.sources.forget(id); unregisterLyrics.forget(id); api.lyricsTools?.forget(id); ownLyrics.shelve(id);
      library.replaceTrack!(id, version, at);
      return api.offline?.remove(id).catch(() => {});
    };
    api.replaceTrack = async (id, replacement) => {
      await useVersion(id, replacement);
      // Another version has its own timing.
      trims.set(id, []);
    };
    if (desktop) { const bridge = desktop; api.waveCache = { getStats: () => bridge.waves.stats(), clear: () => bridge.waves.clear() }; }
    else if (Capacitor.isNativePlatform()) api.waveCache = { getStats: () => SystemUi.getWaveCache(), clear: () => SystemUi.clearWaveCache() };
    const installed = Capacitor.isNativePlatform() ? await NativeApp.getInfo().then(info => ({ version: info.version, versionCode: Number(info.build) })) : { version: APP_VERSION, versionCode: APP_VERSION_CODE };
    api.updates = createUpdates({ http, installed, platform: desktop ? desktop.platform === 'win32' ? 'windows-x64' : 'linux-appimage' : 'android', receivePrereleases: settings.getSnapshot().receivePrereleases === true, installer: createUpdateInstaller(), storage,
    });
    if (settings.getSnapshot().plugins === true && typeof Worker !== 'undefined') {
      const [{ createPluginHost }, { spawnPluginWorker }, { createPluginCatalog }] = await Promise.all([import('./core/plugins/host'), import('./platform/system/plugins'), import('./core/plugins/catalog')]);
      api.pluginCatalog = createPluginCatalog(http);
      api.plugins = createPluginHost({ storage: storage ?? localStorage, extensions, player, library, http, spawn: spawnPluginWorker, diagnostics, locale: () => String(settings.getSnapshot().language ?? 'ru'), notify: text => window.dispatchEvent(new CustomEvent('app:notify', { detail: text })) });
    }
    // Device sync: on when this device has joined a group (Settings → Sync).
    if (typeof RTCPeerConnection !== 'undefined' && typeof crypto?.subtle !== 'undefined') {
      const syncedSettings = settingsSchema.filter(definition => definition.sync).map(definition => definition.key);
      api.sync = createSync({ library, settings, storage, stats, trims, open: combinedTransport(relayTransport(), peerTransport()), diagnostics, syncedSettings: () => syncedSettings,
        device: { name: desktop?.hostname ? `${translate(String(settings.getSnapshot().language), 'sync.name.desktop')} ${desktop.hostname}` : translate(String(settings.getSnapshot().language), desktop ? 'sync.name.desktop' : PLATFORM === 'android' ? 'sync.name.phone' : 'sync.name.web'), kind: desktop ? 'desktop' : PLATFORM === 'android' ? 'phone' : 'web' },
        nowPlaying: () => { const state = player.getSnapshot(), track = state.trackId ? library.getTrack(state.trackId) : undefined; return track ? { track, position: player.livePosition?.().position ?? state.position, playing: state.playing } : null; },
        subscribePlayer: listener => player.subscribe(listener),
        replace: (id, version) => { void useVersion(id, version, version.replacedAt); },
        play: (track, position) => { if (!library.getTrack(track.id)) library.addTracks([track]); player.play([track.id]); player.seek(position); },
      });

    }
    flush = () => { try { library.flush(); audioSettings.flush(); stats.flush(); unregisterLyrics.flush(); } catch { /* Storage can become unavailable while closing. */ } };
  }
  window.addEventListener('online', () => api.environment.setOnline(true)); window.addEventListener('offline', () => api.environment.setOnline(false));
  api.diagnostics = diagnostics;
  if (debug) api.connectivity = debug.createConnectivity(network, diagnostics);
  api.playbackPower = createPlaybackPower();
  if (debug && Capacitor.isNativePlatform()) api.performance = { sampleTransition: duration => SystemUi.sampleFrames({ duration }).then(stats => ({ ...stats })) };
  diagnostics?.record('app', 'start', { platform: PLATFORM, version: APP_VERSION });
  let previousSettings = settings.getSnapshot();
  let restartQueued = false;
  let nativeDebugChange = Promise.resolve();
  const unsubscribeFeatures = settings.subscribe(values => {
    const before = previousSettings;
    previousSettings = values;
    if (before.receivePrereleases !== values.receivePrereleases) void api.updates?.setReceivePrereleases(values.receivePrereleases === true);
    if (before.debugTools !== values.debugTools || before.debugWebView !== values.debugWebView) {
      nativeDebugChange = nativeDebugChange.then(() => applyNativeDebugSettings(values)).catch(() => { window.dispatchEvent(new Event('app:storage-error')); });
    }
  });
  api.restartInterface = async () => {
    if (restartQueued) return;
    restartQueued = true;
    try {
      flush();
      await storage?.flush?.();
      await nativeDebugChange;
      location.reload();
    } catch {
      restartQueued = false;
      window.dispatchEvent(new Event('app:storage-error'));
    }
  };
  async function persistBeforeBackground() {
    flush();
    try { await storage?.flush?.(); }
    catch { window.dispatchEvent(new Event('app:storage-error')); }
  }
  const onHidden = () => { if (document.hidden) void persistBeforeBackground(); };
  window.addEventListener('pagehide', persistBeforeBackground);
  document.addEventListener('visibilitychange', onHidden);
  const unregisterUi = registerBuiltInUi(extensions, { plugins: !!api.plugins, diagnostics: !!debug });
  api.lyricsTools = createLyricsTools(network, storage, diagnostics, id => api.library.getTrack(id)?.title);
  api.library.resolvePlayback = async id => { const track = api.library.getTrack(id); return track ? extensions.sources.resolve(track) : { source: null }; };
  api.imports.start = request => extensions.imports.run(request);
  const unbindEvents = bindCoreEvents(api, extensions);
  const unbindMedia = bindMediaSession(api.trims && !Capacitor.isNativePlatform() ? { ...playedView(api.library, api.player, api.trims), settings } : api, key => translate(String(settings.getSnapshot().language), key));
  // Updates are checked on their own: shortly after start, every few hours while
  // the app is open, and when it returns to the foreground. The prompt is in App.
  const UPDATE_INTERVAL = 3 * 60 * 60_000, UPDATE_RETRY = 20 * 60_000, UPDATE_CHECK_KEY = 'ss_update_last_check';
  let lastUpdateCheck = Number(localStorage.getItem(UPDATE_CHECK_KEY)) || 0;
  const checkUpdates = (force = false) => {
    const updates = api.updates; if (!updates || settings.getSnapshot().autoUpdateCheck === false || document.hidden) return;
    const phase = updates.getSnapshot().phase;
    if (!['idle', 'current', 'behind', 'error', 'available'].includes(phase)) return;
    const wait = phase === 'error' || phase === 'idle' && !lastUpdateCheck ? UPDATE_RETRY : UPDATE_INTERVAL;
    if (!force && Date.now() - lastUpdateCheck < wait) return;
    lastUpdateCheck = Date.now(); try { localStorage.setItem(UPDATE_CHECK_KEY, String(lastUpdateCheck)); } catch {}
    void updates.check({ silent: true });
  };
  const updateCheckTimer = setTimeout(() => checkUpdates(true), 8_000);
  const updateCheckInterval = setInterval(() => checkUpdates(), 10 * 60_000);
  const checkOnResume = () => { if (!document.hidden) checkUpdates(); };
  document.addEventListener('visibilitychange', checkOnResume);
  await emoji;
  mount(App, { target: document.getElementById('app')!, props: { api, debug } });
  if (Capacitor.isNativePlatform()) {
    void SystemUi.addListener('incomingLink', data => window.dispatchEvent(new CustomEvent('app:link', { detail: data.text })));
    void SystemUi.getPendingLink().then(data => { if (data.text) window.dispatchEvent(new CustomEvent('app:link', { detail: data.text })); });
    const updateSystemBars = () => { void SystemUi.setStyle({ light: document.documentElement.dataset.colorScheme === 'light' }); };
    void bindNativeInsets().then(dispose => window.addEventListener('pagehide', dispose, { once: true }));
    updateSystemBars(); window.addEventListener('app:appearance', updateSystemBars);
    void NativeApp.addListener('backButton', () => window.dispatchEvent(new Event('app:back')));
    window.addEventListener('app:root-back', () => { void persistBeforeBackground().then(() => NativeApp.minimizeApp()); });
  }
  if (import.meta.hot) import.meta.hot.dispose(() => { flush(); window.removeEventListener('pagehide', persistBeforeBackground); document.removeEventListener('visibilitychange', onHidden); clearTimeout(updateCheckTimer); clearInterval(updateCheckInterval); document.removeEventListener('visibilitychange', checkOnResume); api.updates?.cancel(); unbindMedia(); unsubscribeFeatures(); api.plugins?.dispose(); disposePlatform(); api.dj?.dispose(); api.player.dispose(); api.audioSettings?.dispose(); api.offline?.dispose(); api.imports.dispose(); api.environment.dispose(); unbindEvents(); unregisterProviders(); unregisterUi(); });
}

void start();
