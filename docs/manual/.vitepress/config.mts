// SPDX-License-Identifier: GPL-2.0-only
import {defineConfig} from 'vitepress';

// The path the site is served under: HAKKAS_MANUAL_BASE when building, else /hakkas/user-manual/
// (decided with the user 2026-10-27); always with a leading and a trailing slash.
const base = ('/' + (process.env.HAKKAS_MANUAL_BASE ?? '/hakkas/user-manual/') + '/').replace(/\/+/g, '/');

// HAKKAS_MANUAL_SITE=currentmakers builds the manual as a part of currentmakers.com (the user's
// request 2026-11-15): the site's logo, its navigation and its dark look (theme/currentmakers.css).
// The site's pages are at HAKKAS_MANUAL_SITE_URL (default https://currentmakers.com), so that a
// test build can point at a local copy. Without it, the manual is plain VitePress.
const currentMakers = process.env.HAKKAS_MANUAL_SITE === 'currentmakers';
const siteUrl = (process.env.HAKKAS_MANUAL_SITE_URL ?? 'https://currentmakers.com').replace(/\/+$/, '');
const siteLink = (text: string, path: string) => ({text, link: siteUrl + path, target: '_self', rel: ''});
const currentMakersConfig = {
    appearance: 'force-dark' as const,
    head: [
        ['script', {}, "document.documentElement.classList.add('cm-site')"],
        ['link', {rel: 'icon', href: siteUrl + '/favicon.ico'}],
    ] as [string, Record<string, string>, string?][],
    themeConfig: {
        logo: siteUrl + '/logo_no-text.svg',
        logoLink: siteUrl + '/',
        siteTitle: 'CurrentMakers',
        nav: [
            siteLink('Home', '/'),
            siteLink('Products', '/products/'),
            siteLink('Software', '/software/'),
            siteLink('Hakkas', '/software/hakkas/'),
            {text: "User's Manual", link: '/'},
            siteLink('Shop', '/products/catalog/'),
            siteLink('Contact', '/contact/'),
        ],
    },
};

// The hakkas User's Manual (plan Section U): the outline decided with the user on 2026-10-27,
// one page per chapter, grouped by part.
export default defineConfig({
    title: "Hakkas User's Manual",
    description: 'Building flow-based control programs with hakkas',
    lang: 'en',
    base,
    cleanUrls: true,
    lastUpdated: false,
    ...(currentMakers ? {appearance: currentMakersConfig.appearance, head: currentMakersConfig.head} : {}),
    themeConfig: {
        ...(currentMakers ? currentMakersConfig.themeConfig : {}),
        search: {provider: 'local'},
        outline: {level: [2, 3], label: 'In this chapter'},
        docFooter: {prev: 'Previous', next: 'Next'},
        sidebar: [
            {text: 'Part I — Getting started', items: [
                {text: '1. Introduction', link: '/getting-started/introduction'},
                {text: '2. Concepts', link: '/getting-started/concepts'},
                {text: '3. First contact', link: '/getting-started/first-contact'},
            ]},
            {text: 'Part II — Example 1: a thermostat', items: [
                {text: '4. Building the thermostat', link: '/thermostat/'},
            ]},
            {text: 'Part III — Working with hakkas', items: [
                {text: '5. The process editor', link: '/working/editor'},
                {text: '6. Processes', link: '/working/processes'},
                {text: '7. Composite block types', link: '/working/composite-types'},
                {text: '8. The environment', link: '/working/environment'},
                {text: '9. Moving work between systems', link: '/working/moving-work'},
                {text: '10. Users, roles and sessions', link: '/working/users'},
                {text: '11. Links between processes', link: '/working/links'},
            ]},
            {text: 'Part IV — Example 2: a heating circuit', items: [
                {text: '12. The heating circuit', link: '/intermediate/'},
            ]},
            {text: 'Part V — Example 3: an air handling unit', items: [
                {text: '13. The air handling unit', link: '/ahu/'},
            ]},
            {text: 'Part VI — Patterns and reference', items: [
                {text: '14. Design patterns', link: '/reference/patterns'},
                {text: '15. Block type reference', link: '/reference/block-types'},
                {text: '16. Administration', link: '/reference/administration'},
            ]},
            {text: 'Appendices', items: [
                {text: 'A. IEC 61131-3 and hakkas', link: '/appendix/iec-61131-3'},
                {text: 'B. Glossary', link: '/appendix/glossary'},
                {text: 'C. Troubleshooting', link: '/appendix/troubleshooting'},
                {text: 'D. The Colibri emulator', link: '/appendix/emulator'},
            ]},
        ],
    },
});
