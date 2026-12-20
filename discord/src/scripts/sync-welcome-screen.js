import { discordApi, getCredentials } from '../utils/discordRest.js';

async function main() {
  const { guildId } = getCredentials();
  const channels = await discordApi('GET', `/guilds/${guildId}/channels`);
  const chId = (name) => {
    const ch = channels.find((c) => c.name === name);
    if (!ch) throw new Error(`Missing channel: ${name}`);
    return ch.id;
  };

  const welcome_channels = [
    ['📜・rules', 'Read the community rules', '📜'],
    ['💎・info', 'Explore Voice Coach', '💎'],
    ['🎭・roles', 'Pick platforms and goals', '🎭'],
    ['💬・general', 'Say hello to the lounge', '💬'],
  ].map(([name, description, emoji_name]) => ({
    channel_id: chId(name),
    description,
    emoji_name,
  }));

  await discordApi(
    'PATCH',
    `/guilds/${guildId}/welcome-screen`,
    {
      enabled: true,
      description: 'Private real-time English speaking coach for Windows and the browser.',
      welcome_channels,
    },
    { reason: 'Voice Coach Welcome Screen Sync' }
  );
  console.log('Synced Welcome Screen with 4 action tasks.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
