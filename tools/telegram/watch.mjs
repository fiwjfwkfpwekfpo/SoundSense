#!/usr/bin/env node
/**
 * Watches the repository (raw.githubusercontent.com, no API token needed) and posts to the channel and the forum:
 *  - a new release or prerelease from the repository’s update feeds;
 *  - new or updated plugins in plugins/catalog.json.
 * TG_TOKEN=… node tools/telegram/watch.mjs        (runs until stopped; see soundsense-bot.service)
 */
import { send, loadState, saveState, config, fetchText, links, sleep } from './lib.mjs';
import { releaseMessage, pluginsMessage } from './content.mjs';
import { lastAnnouncedRelease, publishedReleases } from './releases.mjs';

const INTERVAL = Number(process.env.POLL_SECONDS ?? 300) * 1000;
const log = (...args) => console.log(new Date().toISOString(), ...args);

async function toBoth(text, topicKey) {
  const state = loadState();
  await send(config.channel, text);
  const thread = state.topics?.[topicKey];
  if (thread) await send(config.group, text, { message_thread_id: thread });
}

async function checkReleases() {
  const state = loadState();
  let announced = lastAnnouncedRelease(state.releases);
  for (const { manifest, prerelease } of await publishedReleases(log)) {
    if (manifest.versionCode <= announced) continue;
    // The other platform keeps its existing build when it did not change.
    const changed = name => !manifest.platforms || manifest.platforms[name]?.versionCode === manifest.versionCode;
    const artifacts = Object.entries(manifest.artifacts ?? {}).filter(([name]) => changed(name === 'android' ? 'android' : 'desktop'));
    if (!artifacts.length) continue;
    const platforms = artifacts.map(([name]) => name), first = artifacts[0][1];
    await toBoth(releaseMessage({
      version: manifest.version, prerelease, notes: platforms.includes('android') ? manifest.notes : undefined,
      desktopNotes: platforms.some(name => name !== 'android') ? manifest.desktopNotes ?? manifest.notes : undefined, platforms,
      links: [...new Set(artifacts.map(([, artifact]) => artifact.urls?.[0]).filter(Boolean))],
      size: (first.size / 1024 / 1024).toFixed(1),
    }), 'releases');
    announced = state.releases = manifest.versionCode;
    saveState(state);
    log(`announced ${manifest.version}${prerelease ? ' (prerelease)' : ''}`);
  }
}

async function checkPlugins() {
  const text = await fetchText(`${links.raw}/main/plugins/catalog.json`);
  if (!text) return;
  const catalog = JSON.parse(text).plugins ?? [], state = loadState(); state.plugins ??= {};
  const changed = catalog.filter(plugin => state.plugins[plugin.id] !== plugin.version).map(plugin => ({ ...plugin, isNew: !(plugin.id in state.plugins) }));
  if (!changed.length) return;
  await toBoth(pluginsMessage(changed), 'plugins');
  for (const plugin of changed) state.plugins[plugin.id] = plugin.version;
  saveState(state); log(`announced ${changed.length} plugin(s)`);
}

log('watching', links.repo);
for (;;) {
  for (const task of [checkReleases, checkPlugins]) { try { await task(); } catch (error) { log(task.name, 'failed:', error.message); } }
  await sleep(INTERVAL);
}
