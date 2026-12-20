import { discordApi, getCredentials, clearChannelMessages, findChannelByName } from '../utils/discordRest.js';
import { config } from '../config.js';

async function main() {
  const { guildId } = getCredentials();
  const rolesCh = await findChannelByName(guildId, (c) => c.name.includes('roles'));
  if (!rolesCh) throw new Error('Could not find #roles channel');

  await clearChannelMessages(rolesCh.id);

  await discordApi('POST', `/channels/${rolesCh.id}/messages`, {
    embeds: [
      {
        color: config.colors.obsidian,
        author: { name: 'VOICE COACH • IDENTITY & ALERTS' },
        title: '🎭 Choose Your Roles',
        description:
          'Voice Coach uses Discord built-in **Channels & Roles** at the top of the server list.\n\n' +
          '**Platforms**\n' +
          '`Desktop Windows` • `Web Studio`\n\n' +
          '**Focus**\n' +
          '`IELTS & TOEFL` • `Work & Tech English` • `Daily Fluency` • `Pronunciation`\n\n' +
          '**Accent & Languages**\n' +
          '`US English` • `UK English` • `Arabic & English`\n\n' +
          '**Notifications**\n' +
          '`Release Alerts` • `Announcements` • `Beta Builds`',
      },
    ],
    allowed_mentions: { parse: [] },
  });
  console.log(`Posted roles guide to #${rolesCh.name}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
