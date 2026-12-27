// SPDX-License-Identifier: GPL-2.0-only
// The manual's theme: VitePress' default theme, plus the CurrentMakers look (currentmakers.css),
// which applies only to a build for currentmakers.com (HAKKAS_MANUAL_SITE=currentmakers, see
// config.mts; it marks the page with the class `cm-site`).
import DefaultTheme from 'vitepress/theme';
import './currentmakers.css';

export default DefaultTheme;
