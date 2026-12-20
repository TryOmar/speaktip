import { config } from '../config.js';
import { discordApi, getCredentials, sleep } from '../utils/discordRest.js';

async function main() {
  const { guildId } = getCredentials();
  console.log(`\n[ROLES] Syncing roles for guild ${guildId}...`);

  const existing = await discordApi('GET', `/guilds/${guildId}/roles`);
  const createdOrExisting = [];

  for (const spec of config.roles) {
    let role = existing.find((r) => r.name === spec.name);
    if (!role) {
      role = await discordApi(
        'POST',
        `/guilds/${guildId}/roles`,
        {
          name: spec.name,
          color: spec.color,
          hoist: spec.hoist,
          mentionable: spec.mentionable,
          permissions: spec.permissions,
        },
        { reason: 'Voice Coach Role Sync' }
      );
      console.log(`  + Created role: ${spec.name}`);
      await sleep(450);
    } else {
      role = await discordApi(
        'PATCH',
        `/guilds/${guildId}/roles/${role.id}`,
        {
          color: spec.color,
          hoist: spec.hoist,
          mentionable: spec.mentionable,
          permissions: spec.permissions,
        },
        { reason: 'Voice Coach Role Sync' }
      );
      console.log(`  = Updated role: ${spec.name}`);
    }
    createdOrExisting.push(role);
  }

  // Reorder roles top-to-bottom below the bot's highest managed role
  const refreshed = await discordApi('GET', `/guilds/${guildId}/roles`);
  const botHighest = Math.max(
    ...refreshed.filter((r) => r.managed).map((r) => r.position),
    config.roles.length + 1
  );
  const positionsPayload = createdOrExisting.map((r, i) => ({
    id: r.id,
    position: Math.max(1, botHighest - 1 - i),
  }));

  try {
    await discordApi('PATCH', `/guilds/${guildId}/roles`, positionsPayload, {
      reason: 'Voice Coach Role Hierarchy Ordering',
    });
    console.log(`  âœ“ Ordered ${positionsPayload.length} roles cleanly below bot role.`);
  } catch (e) {
    console.warn(`  ! Role reorder warning: ${e.message}`);
  }

  console.log('[ROLES] Complete.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
