export const config = {
  guildId: process.env.GUILD_ID || '1584042719494545520',
  clientId: process.env.CLIENT_ID || '1538247541311930539',

  colors: {
    emerald: 0x16a34a,
    obsidian: 0x111113,
    surface: 0x19191c,
    teal: 0x14b8a6,
    blue: 0x3b82f6,
    sky: 0x38bdf8,
    amber: 0xf59e0b,
    cyan: 0x06b6d4,
    purple: 0x8b5cf6,
    indigo: 0x6366f1,
    slate: 0x99aab5,
    dividerDark: 0x2b2d31,
  },

  symbols: {
    divider: '────────────────────────────────────────',
  },

  brand: {
    name: 'SpeakTip',
    tagline: 'Speak natural English with a private coach that listens.',
    description:
      'Free, ad-free, local-first spoken English studio for Windows desktop and Chrome/Edge. Real-time grammar coaching, native phrasing upgrades, audio replay, shadowing drills, and searchable daily journals.',
    links: {
      website: 'https://speaktip.vercel.app/',
      privacy: 'https://speaktip.vercel.app/privacy',
      github: 'https://github.com/TryOmar/speaktip',
      discord: 'https://discord.gg/g299X7QjFk',
      donate: 'https://buymeacoffee.com/tryomar',
    },
  },

  // STRICTLY NO EMOJIS IN ROLE NAMES
  roles: [
    // Leadership & Staff (Hoisted)
    { name: 'Founder', color: 0xf59e0b, hoist: true, mentionable: true, permissions: '8' },
    {
      name: 'Admin',
      color: 0x10b981,
      hoist: true,
      mentionable: true,
      permissions: String(
        (1n << 13n) | (1n << 1n) | (1n << 2n) | (1n << 40n) | (1n << 34n) | (1n << 7n)
      ),
    },
    {
      name: 'Moderator',
      color: 0x3b82f6,
      hoist: true,
      mentionable: true,
      permissions: String((1n << 13n) | (1n << 40n) | (1n << 34n)),
    },
    {
      name: 'Bot',
      color: 0x06b6d4,
      hoist: true,
      mentionable: false,
      permissions: String((1n << 4n) | (1n << 28n) | (1n << 14n) | (1n << 15n) | (1n << 13n)),
    },

    // Community Tiers (Hoisted except Member)
    { name: 'Supporter', color: 0x8b5cf6, hoist: true, mentionable: false, permissions: '0' },
    { name: 'Beta Tester', color: 0x6366f1, hoist: true, mentionable: false, permissions: '0' },
    { name: 'Member', color: 0x99aab5, hoist: false, mentionable: false, permissions: '0' },

    // Platforms
    { name: '─── PLATFORMS ───', color: 0x2b2d31, hoist: false, mentionable: false, permissions: '0' },
    { name: 'Desktop Windows', color: 0x16a34a, hoist: false, mentionable: false, permissions: '0' },
    { name: 'Web Studio', color: 0x38bdf8, hoist: false, mentionable: false, permissions: '0' },

    // Focus
    { name: '─── FOCUS ───', color: 0x2b2d31, hoist: false, mentionable: false, permissions: '0' },
    { name: 'IELTS & TOEFL', color: 0x6366f1, hoist: false, mentionable: false, permissions: '0' },
    { name: 'Work & Tech English', color: 0x14b8a6, hoist: false, mentionable: false, permissions: '0' },
    { name: 'Daily Fluency', color: 0xf59e0b, hoist: false, mentionable: false, permissions: '0' },
    { name: 'Pronunciation', color: 0x3b82f6, hoist: false, mentionable: false, permissions: '0' },

    // Accent & Languages
    { name: '─── ACCENT ───', color: 0x2b2d31, hoist: false, mentionable: false, permissions: '0' },
    { name: 'US English', color: 0x38bdf8, hoist: false, mentionable: false, permissions: '0' },
    { name: 'UK English', color: 0x6366f1, hoist: false, mentionable: false, permissions: '0' },
    { name: 'Arabic & English', color: 0x10b981, hoist: false, mentionable: false, permissions: '0' },

    // Notifications
    { name: '─── NOTIFICATIONS ───', color: 0x2b2d31, hoist: false, mentionable: false, permissions: '0' },
    { name: 'Release Alerts', color: 0x16a34a, hoist: false, mentionable: false, permissions: '0' },
    { name: 'Announcements', color: 0xf59e0b, hoist: false, mentionable: false, permissions: '0' },
    { name: 'Beta Builds', color: 0x6366f1, hoist: false, mentionable: false, permissions: '0' },
  ],

  categories: [
    {
      name: '⛩️・SANCTUARY',
      readOnly: true,
      channels: [
        { name: '💎・info', type: 0, topic: 'About SpeakTip, core features, official links, privacy policy, and support.' },
        { name: '📜・rules', type: 0, topic: 'Community guidelines for constructive English practice and feedback.' },
        { name: '📢・announcements', type: 0, upgradeToNews: true, topic: 'Official SpeakTip releases, updates, and ecosystem news.' },
        { name: '📡・network', type: 0, topic: 'Cross-ecosystem release updates followed from sister Joy servers.' },
        { name: '🎭・roles', type: 0, topic: 'Guide to self-assignable platforms, focus areas, accents, and alerts.' },
        { name: '🌐・servers', type: 0, topic: 'Explore all official communities across the Joy Ecosystem.' },
      ],
    },
    {
      name: '💬・COMMUNITY',
      readOnly: false,
      channels: [
        { name: '💬・general', type: 0, topic: 'Main lounge for speakers, learners, and builders.' },
        { name: '🎙️・speaking-tips', type: 0, topic: 'Share shadowing clips, phrasing questions, and pronunciation tips.' },
        { name: '💡・feedback', type: 0, topic: 'Bug reports, feature ideas, and desktop/web testing notes.' },
      ],
    },
    {
      name: '⚡・DEVELOPMENT',
      readOnly: true,
      channels: [
        { name: '💻・github', type: 0, topic: 'Live repository activity and commits from TryOmar/speaktip.' },
        { name: '🛠️・devlog', type: 0, topic: 'Silent live development pushes across sister Joy Ecosystem repos.' },
      ],
    },
    {
      name: '🔊・VOICE',
      readOnly: false,
      channels: [
        { name: '🔊・Lounge', type: 2 },
        { name: '👥・Duo Practice', type: 2, userLimit: 2 },
        { name: '🌙・AFK', type: 2 },
      ],
    },
    {
      name: '🔒・STAFF',
      readOnly: false,
      staffOnly: true,
      channels: [
        { name: '🛡️・staff', type: 0, topic: 'Private moderation, community updates anchor, and staff coordination.' },
      ],
    },
  ],
};

export const SERVER_BLUEPRINT = config;
