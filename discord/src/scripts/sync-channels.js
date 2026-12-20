import { config } from '../config.js';
import { discordApi, getCredentials, sleep } from '../utils/discordRest.js';

const ADD_REACTIONS = 1n << 6n;
const VIEW_CHANNEL = 1n << 10n;
const SEND_MESSAGES = 1n << 11n;
const CREATE_PUBLIC_THREADS = 1n << 35n;
const CREATE_PRIVATE_THREADS = 1n << 36n;

async function main() {
  const { guildId } = getCredentials();
  console.log(`\n[CHANNELS] Syncing categories and channels for guild ${guildId}...`);

  const roles = await discordApi('GET', `/guilds/${guildId}/roles`);
  const roleByName = (n) => roles.find((r) => r.name === n);

  const staffRoleIds = ['Founder', 'Admin', 'Moderator', 'Bot']
    .map((n) => roleByName(n)?.id)
    .filter(Boolean);

  const channels = await discordApi('GET', `/guilds/${guildId}/channels`);
  let catPos = 0;

  for (const catSpec of config.categories) {
    const overwrites = [];
    if (catSpec.readOnly) {
      overwrites.push({
        id: guildId,
        type: 0,
        allow: String(VIEW_CHANNEL | ADD_REACTIONS),
        deny: String(SEND_MESSAGES | CREATE_PUBLIC_THREADS | CREATE_PRIVATE_THREADS),
      });
      for (const id of staffRoleIds) {
        overwrites.push({ id, type: 0, allow: String(SEND_MESSAGES), deny: '0' });
      }
    } else if (catSpec.staffOnly) {
      overwrites.push({ id: guildId, type: 0, allow: '0', deny: String(VIEW_CHANNEL) });
      for (const id of staffRoleIds) {
        overwrites.push({ id, type: 0, allow: String(VIEW_CHANNEL | SEND_MESSAGES), deny: '0' });
      }
    }

    let category = channels.find((c) => c.type === 4 && c.name === catSpec.name);
    if (!category) {
      category = await discordApi(
        'POST',
        `/guilds/${guildId}/channels`,
        {
          name: catSpec.name,
          type: 4,
          position: catPos++,
          permission_overwrites: overwrites,
        },
        { reason: 'Voice Coach Channel Sync' }
      );
      channels.push(category);
      console.log(`  + Created category: ${category.name}`);
      await sleep(450);
    } else {
      await discordApi('PATCH', `/channels/${category.id}`, {
        position: catPos++,
        permission_overwrites: overwrites,
      });
      console.log(`  = Updated category: ${category.name}`);
    }

    let chPos = 0;
    for (const chSpec of catSpec.channels) {
      let ch = channels.find((c) => c.name === chSpec.name && c.parent_id === category.id);
      if (!ch) {
        const body = {
          name: chSpec.name,
          type: chSpec.type,
          parent_id: category.id,
          position: chPos++,
          permission_overwrites: overwrites,
        };
        if (chSpec.topic) body.topic = chSpec.topic;
        if (chSpec.userLimit) body.user_limit = chSpec.userLimit;

        ch = await discordApi('POST', `/guilds/${guildId}/channels`, body, {
          reason: 'Voice Coach Channel Sync',
        });
        channels.push(ch);
        console.log(`    + Created channel: ${ch.name} (${ch.id})`);
        await sleep(450);
      } else {
        const patch = {
          position: chPos++,
          permission_overwrites: overwrites,
        };
        if (chSpec.topic && ch.topic !== chSpec.topic) patch.topic = chSpec.topic;
        if (chSpec.userLimit && ch.user_limit !== chSpec.userLimit) {
          patch.user_limit = chSpec.userLimit;
        }
        await discordApi('PATCH', `/channels/${ch.id}`, patch, {
          reason: 'Voice Coach Channel Sync',
        });
        console.log(`    = Synced: ${ch.name} (${ch.id})`);
      }
    }
  }

  console.log('[CHANNELS] Complete.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
