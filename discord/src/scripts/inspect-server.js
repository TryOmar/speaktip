import { discordApi, getCredentials } from '../utils/discordRest.js';

async function main() {
  const { guildId } = getCredentials();
  const [guild, channels, roles] = await Promise.all([
    discordApi('GET', `/guilds/${guildId}?with_counts=true`),
    discordApi('GET', `/guilds/${guildId}/channels`),
    discordApi('GET', `/guilds/${guildId}/roles`),
  ]);

  console.log(`\n=== ${guild.name} (${guild.id}) ===`);
  console.log(`Owner ID: ${guild.owner_id}`);
  console.log(`Members: ~${guild.approximate_member_count ?? '?'}`);
  console.log(`Features: ${(guild.features || []).join(', ') || 'none'}`);
  console.log(`Rules Channel ID: ${guild.rules_channel_id || 'none'}`);
  console.log(`Public Updates Channel ID: ${guild.public_updates_channel_id || 'none'}`);

  console.log('\nRoles (top to bottom):');
  for (const r of [...roles].sort((a, b) => b.position - a.position)) {
    const tag = r.managed ? ' [BOT]' : r.hoist ? ' [HOIST]' : '';
    console.log(`  ${String(r.position).padStart(2, ' ')} | ${r.name}${tag} (${r.id})`);
  }

  console.log('\nChannels:');
  const cats = channels.filter((c) => c.type === 4).sort((a, b) => a.position - b.position);
  for (const cat of cats) {
    console.log(`  [${cat.name}] (${cat.id})`);
    const kids = channels
      .filter((c) => c.parent_id === cat.id)
      .sort((a, b) => a.position - b.position);
    for (const ch of kids) {
      const tag = ch.type === 2 ? 'VOICE' : ch.type === 5 ? 'NEWS' : 'TEXT';
      console.log(`    - ${tag} ${ch.name} (${ch.id})`);
    }
  }

  const uncategorized = channels.filter((c) => c.type !== 4 && !c.parent_id);
  if (uncategorized.length) {
    console.log('  [Uncategorized]');
    for (const ch of uncategorized) {
      const tag = ch.type === 2 ? 'VOICE' : ch.type === 5 ? 'NEWS' : 'TEXT';
      console.log(`    - ${tag} ${ch.name} (${ch.id})`);
    }
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
