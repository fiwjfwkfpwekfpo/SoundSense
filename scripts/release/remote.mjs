import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO } from './github-release.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const TOKEN_FILE = join(root, '.release/github-token'), CONFIG = join(root, '.release/config.json');
export const config = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, 'utf8')) : {};
/** With a token file (fine-grained, Contents: read and write) branches are pushed over HTTPS; otherwise over SSH. */
export const REMOTE = process.env.SS_RELEASES_REMOTE ?? (existsSync(TOKEN_FILE) ? `https://github.com/${REPO}.git` : `git@github.com:${REPO}.git`);
export const gitAuth = existsSync(TOKEN_FILE) ? ['-c', `http.extraheader=Authorization: Basic ${Buffer.from(`x-access-token:${readFileSync(TOKEN_FILE, 'utf8').trim()}`).toString('base64')}`, ...(config.proxy ? ['-c', `http.proxy=${config.proxy}`] : [])] : [];
