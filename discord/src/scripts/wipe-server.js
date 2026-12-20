import { discordApi, getCredentials, sleep } from '../utils/discordRest.js';

async function main() {
  if (!process.argv.includes('--confirm')) {
    console.error('Refusing to wipe without explicit --confirm flag.');
    console.error('Usage: node src/scripts/wipe-server.js --confirm');
    process.exit(1);
  }

  const { guildId } = getCredentials();
  console.log(`\n[WIPE] Cleaning guild ${guildId}...`);

  try {
    await discordApi('PATCH', `/guilds/${guildId}/welcome-screen`, {
      enabled: false,
      welcome_channels: [],
    });
  } catch {
    // Ignore if welcome screen is not enabled
  }

  const channels = await discordApi('GET', `/guilds/${guildId}/channels`);
  const nonCats = channels.filter((c) => c.type !== 4);
  const cats = channels.filter((c) => c.type === 4);

  for (const ch of nonCats) {
    try {
      await discordApi('DELETE', `/channels/${ch.id}`, undefined, {
        reason: 'Voice Coach Ecosystem Rebuild',
      });
      console.log(`  - Deleted channel: ${ch.name}`);
      await sleep(450);
    } catch (e) {
      console.warn(`  ! Could not delete channel ${ch.name}: ${e.message}`);
    }
  }
  for (const cat of cats) {
    try {
      await discordApi('DELETE', `/channels/${cat.id}`, undefined, {
        reason: 'Voice Coach Ecosystem Rebuild',
      });
      console.log(`  - Deleted category: ${cat.name}`);
      await sleep(450);
    } catch (e) {
      console.warn(`  ! Could not delete category ${cat.name}: ${e.message}`);
    }
  }

  const roles = await discordApi('GET', `/guilds/${guildId}/roles`);
  for (const r of roles) {
    if (r.id === guildId || r.managed) continue;
    try {
      await discordApi('DELETE', `/guilds/${guildId}/roles/${r.id}`, undefined, {
        reason: 'Voice Coach Ecosystem Rebuild',
      });
      console.log(`  - Deleted role: ${r.name}`);
      await sleep(450);
    } catch (e) {
      console.warn(`  ! Could not delete role ${r.name}: ${e.message}`);
    }
  }

  console.log('[WIPE] Complete.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
