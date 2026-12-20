import { discordApi, getCredentials, clearChannelMessages, findChannelByName } from '../utils/discordRest.js';
import { config } from '../config.js';

async function main() {
  const { guildId } = getCredentials();
  const rulesCh = await findChannelByName(guildId, (c) => c.name.includes('rules'));
  if (!rulesCh) throw new Error('Could not find #rules channel');

  const tipsCh = await findChannelByName(guildId, (c) => c.name.includes('speaking-tips'));
  const feedbackCh = await findChannelByName(guildId, (c) => c.name.includes('feedback'));
  const tipsRef = tipsCh ? `<#${tipsCh.id}>` : 'the speaking tips channel';
  const feedbackRef = feedbackCh ? `<#${feedbackCh.id}>` : 'the feedback channel';

  await clearChannelMessages(rulesCh.id);

  await discordApi('POST', `/channels/${rulesCh.id}/messages`, {
    embeds: [
      {
        color: config.colors.obsidian,
        author: { name: 'VOICE COACH • COMMUNITY GUIDELINES' },
        title: '📜 Community Rules',
        description:
          '> Four simple guidelines to keep Voice Coach supportive, focused, and respectful.\n\n' +
          '**1. Be Encouraging**\n' +
          '> • Learning a spoken language takes courage. Never mock accents or mistakes.\n\n' +
          '**2. Give Actionable Feedback**\n' +
          `> • Share clear phrasing suggestions and shadowing advice in ${tipsRef}.\n\n` +
          '**3. Protect Privacy**\n' +
          '> • Never share private recordings, API keys, or confidential work calls.\n\n' +
          '**4. Keep Contributions Aligned**\n' +
          `> • Discuss large bugs, features, or PR ideas in ${feedbackRef} before opening big pull requests.`,
        footer: { text: 'Voice Coach Protocol • Enforced by Founder & Staff' },
      },
    ],
    allowed_mentions: { parse: [] },
  });
  console.log(`Posted rules to #${rulesCh.name}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
