// The docs site: Starlight for the shell (navigation, search, themes, guides in src/content/docs)
// plus custom pages in src/pages that render the generated data in .generated/ (API reference,
// examples, backends, changelog). Run scripts/build-data.mjs before `astro build`/`astro dev`;
// generate.sh does both.
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { unified } from '@astrojs/markdown-remark';
import { BASE, REPO_URL, SITE } from './scripts/lib/config.mjs';
import { remarkBaseLinks, remarkCutPreamble } from './scripts/lib/remark-cut.mjs';

export default defineConfig({
  site: SITE,
  base: BASE,
  outDir: './site',
  trailingSlash: 'always',
  markdown: { processor: unified({ remarkPlugins: [remarkCutPreamble, remarkBaseLinks] }) },
  integrations: [
    starlight({
      title: 'GG Web Engine',
      description:
        'Open-source TypeScript game engine for the browser: peer-to-peer multiplayer physics with no game server, cars and character controllers built in, on Three.js or Pixi.js with Rapier, Ammo.js or Matter.js.',
      logo: { src: './src/assets/logo.svg', replacesTitle: false },
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: REPO_URL }],
      editLink: { baseUrl: `${REPO_URL}/edit/main/documentation/` },
      lastUpdated: true,
      customCss: [
        '@fontsource/ibm-plex-sans/400.css',
        '@fontsource/ibm-plex-sans/500.css',
        '@fontsource/ibm-plex-sans/600.css',
        '@fontsource/sora/600.css',
        '@fontsource/sora/700.css',
        '@fontsource-variable/jetbrains-mono',
        './src/styles/theme.css',
        './src/styles/api.css',
        './src/styles/components.css',
      ],
      components: {
        Header: './src/components/overrides/Header.astro',
        Hero: './src/components/overrides/Hero.astro',
        MobileMenuFooter: './src/components/overrides/MobileMenuFooter.astro',
        MarkdownContent: './src/components/overrides/MarkdownContent.astro',
      },
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: `${SITE}${BASE}/og.png` } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
      ],
      expressiveCode: { themes: ['github-dark-default', 'github-light-default'], styleOverrides: { borderRadius: '10px' } },
      sidebar: [
        { label: 'Start here', items: [{ autogenerate: { directory: 'learn/start' } }] },
        { label: 'Core concepts', items: [{ autogenerate: { directory: 'learn/concepts' } }] },
        { label: 'Building games', items: [{ autogenerate: { directory: 'learn/building' } }] },
        { label: 'Going further', items: [{ autogenerate: { directory: 'learn/shipping' } }] },
        {
          label: 'Reference',
          items: [
            { label: 'API reference', link: '/api/' },
            { label: 'Backends', link: '/backends/' },
            { label: 'Examples', link: '/examples/' },
            { label: 'Showcase', link: '/showcase/' },
            { label: 'Changelog', link: '/changelog/' },
            { label: 'About these docs', link: '/docs-health/' },
          ],
        },
      ],
    }),
  ],
});
