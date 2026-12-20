import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const map = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)\s*$/);
    if (match) {
      map[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
    }
  }
  return map;
}

export function getCredentials({ requireGuild = true } = {}) {
  const localEnv = loadEnvFile(path.join(ROOT_DIR, '.env'));
  const token = process.env.DISCORD_TOKEN || localEnv.DISCORD_TOKEN || '';
  const guildId = process.env.GUILD_ID || localEnv.GUILD_ID || '';
  const clientId = process.env.CLIENT_ID || localEnv.CLIENT_ID || '1538247541311930539';

  if (!token) {
    throw new Error('Missing DISCORD_TOKEN in environment or discord/.env');
  }
  if (requireGuild && !guildId) {
    throw new Error('Missing GUILD_ID in environment or discord/.env');
  }
  return { token, guildId, clientId };
}

// Proactive rate-limit state to avoid 429 storms across sequential Discord calls
let lastMutatingCallAt = 0;
let bucketPauseUntil = 0;
const MIN_MUTATION_GAP_MS = 350;

export async function discordApi(method, endpoint, body, { reason } = {}) {
  const { token } = getCredentials({ requireGuild: false });
  const headers = {
    Authorization: `Bot ${token}`,
    'Content-Type': 'application/json',
  };
  if (reason) headers['X-Audit-Log-Reason'] = encodeURIComponent(reason);
  const isMutation = method !== 'GET' && method !== 'HEAD';

  for (let attempt = 0; attempt < 5; attempt++) {
    const now = Date.now();
    if (bucketPauseUntil > now) {
      await sleep(bucketPauseUntil - now);
    }
    if (isMutation) {
      const gap = Date.now() - lastMutatingCallAt;
      if (gap < MIN_MUTATION_GAP_MS) {
        await sleep(MIN_MUTATION_GAP_MS - gap);
      }
      lastMutatingCallAt = Date.now();
    }

    const res = await fetch(`https://discord.com/api/v10${endpoint}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    // Proactively honor Discord's X-RateLimit headers before hitting 429
    const remaining = res.headers.get('x-ratelimit-remaining');
    const resetAfter = Number(res.headers.get('x-ratelimit-reset-after') || '0');
    if (remaining === '0' && Number.isFinite(resetAfter) && resetAfter > 0) {
      bucketPauseUntil = Math.max(bucketPauseUntil, Date.now() + Math.ceil(resetAfter * 1000) + 300);
    }

    if (res.status === 429) {
      const data = await res.json().catch(() => ({}));
      const jitter = 250 + Math.floor(Math.random() * 350);
      const waitMs = Math.ceil(Math.max(data.retry_after ?? 1, 1) * 1000) + jitter;
      console.warn(
        `  [rate-limit] 429 on ${method} ${endpoint} (global=${Boolean(data.global)}) waiting ${waitMs}ms`
      );
      await sleep(waitMs);
      continue;
    }

    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = new Error(`Discord API ${method} ${endpoint} -> ${res.status}: ${text}`);
      err.status = res.status;
      err.rawError = json;
      throw err;
    }
    return json;
  }

  throw new Error(`Discord API ${method} ${endpoint} exceeded retry limit`);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Replace prior messages in a channel so re-running post scripts stays idempotent
export async function clearChannelMessages(channelId, limit = 50) {
  const msgs = await discordApi('GET', `/channels/${channelId}/messages?limit=${limit}`);
  for (const msg of msgs) {
    try {
      await discordApi('DELETE', `/channels/${channelId}/messages/${msg.id}`);
      await sleep(250);
    } catch {
      // Ignore individual delete failures (e.g., system messages)
    }
  }
}

export async function findChannelByName(guildId, matcher) {
  const channels = await discordApi('GET', `/guilds/${guildId}/channels`);
  return channels.find((c) => c.type !== 4 && matcher(c)) || null;
}

export function generateSnowflake(offset = 0n) {
  const discordEpoch = 1420070400000n;
  const ms = BigInt(Date.now()) - discordEpoch;
  return ((ms << 22n) | ((offset & 0x3fffffn) + BigInt(Math.floor(Math.random() * 1000)))).toString();
}
