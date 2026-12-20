import { discordApi, getCredentials, generateSnowflake } from '../utils/discordRest.js';

async function main() {
  const { guildId } = getCredentials();
  const [channels, roles] = await Promise.all([
    discordApi('GET', `/guilds/${guildId}/channels`),
    discordApi('GET', `/guilds/${guildId}/roles`),
  ]);

  const chByName = (part) => channels.find((c) => c.type !== 4 && c.name.includes(part));
  const roleId = (name) => {
    const r = roles.find((x) => x.name === name);
    if (!r) throw new Error(`Missing role: ${name}`);
    return r.id;
  };

  const rulesCh = chByName('rules');
  const staffCh = chByName('staff');
  if (!rulesCh || !staffCh) throw new Error('Run sync:channels first');

  // Enable COMMUNITY mode with private staff channel as public_updates_channel_id
  await discordApi('PATCH', `/guilds/${guildId}`, {
    features: ['COMMUNITY'],
    rules_channel_id: rulesCh.id,
    public_updates_channel_id: staffCh.id,
    verification_level: 1,
    explicit_content_filter: 2,
    default_message_notifications: 1,
    preferred_locale: 'en-US',
    description:
      'Private real-time English speaking coach for Windows desktop and Chrome/Edge. Live grammar diffs, shadowing drills, and local-first privacy.',
  });

  // Upgrade #announcements to type 5 after public_updates_channel_id points to staff
  const annCh = chByName('announcements');
  if (annCh && annCh.type === 0) {
    await discordApi('PATCH', `/channels/${annCh.id}`, { type: 5 });
  }

  const defaultChannelIds = [
    '💎・info',
    '📜・rules',
    '📢・announcements',
    '📡・network',
    '🎭・roles',
    '🌐・servers',
    '💬・general',
    '🎙️・speaking-tips',
    '💡・feedback',
  ]
    .map((n) => channels.find((c) => c.name === n)?.id)
    .filter(Boolean);

  const memberRoleId = roleId('Member');
  const opt = (title, description, emojiName, roleNames) => ({
    id: generateSnowflake(BigInt(Math.floor(Math.random() * 100000))),
    title,
    description,
    emoji: { name: emojiName },
    role_ids: roleNames.map((rn) => roleId(rn)),
    channel_ids: [],
  });

  const prompts = [
    {
      id: generateSnowflake(1n),
      type: 0,
      title: 'How do you use Voice Coach?',
      single_select: false,
      required: true,
      in_onboarding: true,
      options: [
        { ...opt('Desktop Windows', '24/7 private desktop app with dual-track capture', '🖥️', ['Desktop Windows']), role_ids: [memberRoleId, roleId('Desktop Windows')] },
        { ...opt('Web Studio', 'Local Next.js practice room in Chrome or Edge', '🌐', ['Web Studio']), role_ids: [memberRoleId, roleId('Web Studio')] },
      ],
    },
    {
      id: generateSnowflake(2n),
      type: 0,
      title: 'What is your main speaking goal?',
      single_select: false,
      required: false,
      in_onboarding: true,
      options: [
        opt('IELTS & TOEFL', 'Exam speaking prep and academic phrasing', '🎓', ['IELTS & TOEFL']),
        opt('Work & Tech English', 'Standups, interviews, and presentations', '💼', ['Work & Tech English']),
        opt('Daily Fluency', 'Natural everyday conversations', '💬', ['Daily Fluency']),
        opt('Pronunciation', 'Shadowing drills and clarity', '🎙️', ['Pronunciation']),
      ],
    },
    {
      id: generateSnowflake(3n),
      type: 0,
      title: 'Which English or language track?',
      single_select: false,
      required: false,
      in_onboarding: true,
      options: [
        opt('US English', 'American phrasing and voices', '🇺🇸', ['US English']),
        opt('UK English', 'British phrasing and voices', '🇬🇧', ['UK English']),
        opt('Arabic & English', 'Bilingual switching tips', '🌍', ['Arabic & English']),
      ],
    },
    {
      id: generateSnowflake(4n),
      type: 0,
      title: 'Which updates do you want?',
      single_select: false,
      required: false,
      in_onboarding: true,
      options: [
        opt('Release Alerts', 'New desktop and web releases', '🚀', ['Release Alerts']),
        opt('Announcements', 'Major Voice Coach news and milestones', '📢', ['Announcements']),
        opt('Beta Builds', 'Early testing builds and feedback rounds', '🧪', ['Beta Builds']),
      ],
    },
  ];

  await discordApi(
    'PUT',
    `/guilds/${guildId}/onboarding`,
    { prompts, default_channel_ids: defaultChannelIds, enabled: true, mode: 0 },
    { reason: 'Voice Coach 4-Step Pre-Join Onboarding' }
  );
  console.log('Enabled COMMUNITY mode, upgraded announcements, and synced 4-step onboarding.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
