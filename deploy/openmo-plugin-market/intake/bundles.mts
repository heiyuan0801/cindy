export interface SkillBundle {
  source: string;
  id: string;
  name: string;
  title: string;
  icon: string;
  skills: string[];
  en: string;
  zh: string;
  exampleEn: string;
  exampleZh: string;
}

export const bundles: SkillBundle[] = [
  {
    source: 'superpowers',
    id: 'openmo-superpowers',
    name: 'Superpowers · Debugging and testing',
    title: 'Superpowers · 调试与测试',
    icon: 'assets/app-icon.png',
    skills: ['systematic-debugging', 'test-driven-development', 'receiving-code-review', 'verification-before-completion'],
    en: 'Trace a bug, design a failing test, review feedback and verify the fix.',
    zh: '定位故障、编写回归测试、核对评审建议，并验证修复结果。',
    exampleEn: 'Find out why this test fails intermittently and propose a minimal reproduction.',
    exampleZh: '帮我定位这个测试偶尔失败的原因，给出最小复现步骤。',
  },
  {
    source: 'expo',
    id: 'openmo-expo-ui',
    name: 'Expo · Interface design',
    title: 'Expo · 界面开发',
    icon: 'assets/expo.png',
    skills: ['building-native-ui', 'expo-tailwind-setup', 'use-dom'],
    en: 'Build navigation, native screens, styles and DOM components for Expo apps.',
    zh: '为 Expo 应用设计导航、原生页面、Tailwind 样式与 DOM 组件。',
    exampleEn: 'Review the tab navigation of my Expo app and suggest accessibility improvements.',
    exampleZh: '检查这个 Expo 应用的底部导航，指出哪些操作会让读屏用户困惑。',
  },
  {
    source: 'expo',
    id: 'openmo-expo-native',
    name: 'Expo · Native modules',
    title: 'Expo · 原生模块',
    icon: 'assets/expo.png',
    skills: ['expo-module', 'expo-ui-jetpack-compose', 'expo-ui-swift-ui', 'expo-dev-client'],
    en: 'Work with Expo modules, Jetpack Compose, SwiftUI and development builds.',
    zh: '在 Expo 中开发原生模块，接入 Compose、SwiftUI 并准备开发构建。',
    exampleEn: 'Sketch a native date picker for both iOS and Android in this Expo project.',
    exampleZh: '为这个 Expo 项目设计一个兼容 iOS 和 Android 的原生日期选择器。',
  },
  {
    source: 'expo',
    id: 'openmo-expo-services',
    name: 'Expo · Data and delivery',
    title: 'Expo · 数据与交付',
    icon: 'assets/expo.png',
    skills: ['native-data-fetching', 'expo-api-routes', 'upgrading-expo', 'expo-deployment'],
    en: 'Review data fetching, API routes, SDK upgrades and release steps. Deployment needs your own accounts.',
    zh: '检查数据请求、API 路由、SDK 升级与发版步骤，实际部署需要自己的账号。',
    exampleEn: 'Review SDK upgrade risks and give me a local test plan. Do not deploy.',
    exampleZh: '帮我检查升级 Expo SDK 的风险，列出本地验证步骤，先不部署。',
  },
  {
    source: 'supabase',
    id: 'openmo-postgres',
    name: 'Supabase · Postgres review',
    title: 'Supabase · Postgres 审查',
    icon: 'assets/logo.png',
    skills: ['supabase-postgres-best-practices'],
    en: 'Review Postgres queries, indexes and row level security from supplied SQL, without a database connection.',
    zh: '根据提供的 SQL 检查查询、索引和行级安全策略，无需连接数据库。',
    exampleEn: 'Read this query and its execution plan and explain which indexes would help.',
    exampleZh: '根据这段查询与执行计划，指出可能缺少的索引，暂不执行 SQL。',
  },
];
