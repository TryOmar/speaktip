import { discordApi, getCredentials, clearChannelMessages, findChannelByName } from '../utils/discordRest.js';
import { config } from '../config.js';

async function main() {
  const { guildId } = getCredentials();
  const infoCh = await findChannelByName(guildId, (c) => c.name.includes('info'));
  if (!infoCh) throw new Error('Could not find #info channel');

  const rulesCh = await findChannelByName(guildId, (c) => c.name.includes('rules'));
  const rolesCh = await findChannelByName(guildId, (c) => c.name.includes('roles'));
  const tipsCh = await findChannelByName(guildId, (c) => c.name.includes('speaking-tips'));
  const feedbackCh = await findChannelByName(guildId, (c) => c.name.includes('feedback'));

  const rulesRef = rulesCh ? `<#${rulesCh.id}>` : 'the rules channel';
  const rolesRef = rolesCh ? `<#${rolesCh.id}>` : 'the roles channel';
  const tipsRef = tipsCh ? `<#${tipsCh.id}>` : 'the speaking tips channel';
  const feedbackRef = feedbackCh ? `<#${feedbackCh.id}>` : 'the feedback channel';

  await clearChannelMessages(infoCh.id);

  const embeds = [
    {
      color: config.colors.obsidian,
      author: { name: 'VOICE COACH • OFFICIAL COMMUNITY' },
      title: '💎 Voice Coach: Private Real-Time English Coaching',
      description:
        '> Free, ad-free, local-first spoken English studio for Windows desktop and Chrome/Edge.\n\n' +
        'Speak naturally or read from a teleprompter, get instant grammar corrections with more native phrasing, replay your own voice, and drill tricky phrases until they stick.',
    },
    {
      color: config.colors.emerald,
      title: 'Core Features',
      description:
        '**Live Grammar Coaching**\n' +
        'Review one clean card per sentence with exact error highlights, clear tips, and Conversational, Professional, or IELTS register modes.\n\n' +
        '**Teleprompter, Replay & Shadowing**\n' +
        'Read scripts with pacing estimates, replay your own spoken sentences, and score your shadowing drills word by word.\n\n' +
        '**Journal, Analytics & Flashcards**\n' +
        'Search past transcripts, star phrases, export daily Markdown logs, and practice recurring slips with built-in flashcards.\n\n' +
        '**Windows Desktop Dual-Track Studio**\n' +
        'Listen privately across your microphone and Discord calls with echo cancellation, plus optional 100% offline Ollama mode.',
    },
    {
      color: config.colors.blue,
      title: 'Official Links & Privacy',
      description:
        '**Website**\n' +
        `${config.brand.links.website}\n\n` +
        '**Privacy Policy**\n' +
        `${config.brand.links.privacy}\n\n` +
        '**GitHub (Open Source)**\n' +
        `${config.brand.links.github}\n\n` +
        '**Support Development**\n' +
        `${config.brand.links.donate}`,
    },
    {
      color: config.colors.purple,
      title: 'Get Involved & Support',
      description:
        'Voice Coach is free, ad-free, and local-first. Your audio recordings and journals stay on your own computer.\n\n' +
        `> • Read community guidelines in ${rulesRef}\n` +
        `> • Pick your platforms, focus, and alerts in ${rolesRef}\n` +
        `> • Share shadowing tips and phrasing questions in ${tipsRef}\n` +
        `> • Post bugs, ideas, or PR proposals in ${feedbackRef} before opening large pull requests\n\n` +
        '**Supporters Perk**\n' +
        'Buy Me a Coffee supporters are added manually to our supporters wall and receive the `Supporter` Discord role.',
      footer: { text: 'Voice Coach v2.0 • Local-First • Free & Open Source' },
    },
  ];

  await discordApi('POST', `/channels/${infoCh.id}/messages`, {
    embeds,
    allowed_mentions: { parse: [] },
  });
  console.log(`Posted 4-card info suite to #${infoCh.name}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
