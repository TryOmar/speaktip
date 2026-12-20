import fs from 'node:fs';
import { config } from '../config.js';
import {
  clearChannelMessages,
  discordApi,
  findChannelByName,
  getCredentials,
  sleep,
} from '../utils/discordRest.js';

const REGISTRY_PATH = 'D:/Projects/Products/discord-command-center/servers.json';

function loadSisterServers(currentGuildId) {
  if (!fs.existsSync(REGISTRY_PATH)) return [];
  const data = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  return (data.servers || []).filter(
    (s) =>
      s.status === 'active' &&
      s.inviteUrl &&
      s.slug !== 'Voice Coach' &&
      s.guildId !== currentGuildId
  );
}

async function main() {
  const { guildId } = getCredentials();
  const serversCh = await findChannelByName(guildId, (c) => c.name.includes('servers'));
  if (!serversCh) throw new Error('Could not find #ًںŒگمƒ»servers channel');

  await clearChannelMessages(serversCh.id);

  await discordApi('POST', `/channels/${serversCh.id}/messages`, {
    embeds: [
      {
        color: config.colors.obsidian,
        title: 'ًںŒگ The Joy Ecosystem Network',
        description:
          'Explore all official apps, developer tools, and communities built by AmeerJoy.\n' +
          'Click any card button below to join a sister server.',
      },
    ],
  });
  await sleep(500);

  const sisters = loadSisterServers(guildId);
  for (const s of sisters) {
    await discordApi('POST', `/channels/${serversCh.id}/messages`, {
      embeds: [
        {
          color: config.colors.emerald,
          title: s.name,
          description: s.description,
        },
      ],
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 5,
              label: 'Join Server',
              url: s.inviteUrl,
            },
          ],
        },
      ],
    });
    await sleep(500);
  }

  console.log(`âœ“ Posted network header + ${sisters.length} sister server cards to #${serversCh.name}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
