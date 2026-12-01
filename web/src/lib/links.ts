/**
 * Site links shown in the map's credits (the info button), next to the basemap
 * credits. MapLibre renders these strings as HTML, so keep them to plain,
 * trusted markup.
 */
export const CONTACT_EMAIL = 'hello@ceqamap.org';
export const SUPPORT_URL = 'https://ko-fi.com/ceqamap';

export const SITE_CREDITS: string[] = [
  `<a class="credit-link" href="mailto:${CONTACT_EMAIL}">Contact</a>`,
  `<a class="credit-link" href="${SUPPORT_URL}" target="_blank" rel="noopener">Support CEQA Map</a>`,
];
