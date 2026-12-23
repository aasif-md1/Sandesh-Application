import { clerkEmail } from './verification-email.js';

const logo = 'https://sandesh-chat-omega.vercel.app/apple-touch-icon.png';
const wordmark = '<img src="' + logo + '" width="42" height="42" alt="" style="vertical-align:middle;margin-right:9px;border:0"><strong style="vertical-align:middle;font:700 24px Arial,Helvetica,sans-serif;letter-spacing:-1px;color:#006765">Sandesh</strong>';
const palette = { '#111827': '#143334', '#131316': '#006765', '#000000': '#133334',
  '#757575': '#486766', '#9ca3af': '#537371', '#b7b8c2': '#c7dfda', '#eeeef0': '#d9ebe7', '#fafafb': '#eef8f5' };
const theme = value => value.replace(/#[0-9a-f]{6}\b/gi, color => palette[color.toLowerCase()] || color);
const variables = text => (text.match(/{{[^{}]+}}/g) || []).filter(part => part !== '{{> app_logo}}').sort().join('\n');

export function brandTemplate(t) {
  if (!t.can_edit_body) return null;
  if (t.slug === 'verification_code') return clerkEmail();
  if (t.body.includes(logo) && t.body.includes('Sandesh</strong>')) return null;
  if (t.can_revert || !t.body.includes('{{> app_logo}}') || !t.markup.includes('{{> app_logo}}')) {
    throw new Error('Review custom layout for ' + t.slug);
  }
  // Keep provider conditionals, legal copy, device details and signed links.
  const body = theme(t.body)
    .replace('{{> app_logo}}', wordmark)
    .replace(/(<body\b[^>]*background-color: )#ffffff/i, '$1#eff7f5')
    .replace(/(class="main container" style=")/, '$1border-radius:18px;overflow:hidden;border:1px solid #d1e7e2;border-top:4px solid #00837d;')
    .replace(/color: #133334; text-decoration: underline/g, 'color: #006765; text-decoration: underline')
    .replace(/border-radius: 0px;/g, 'border-radius: 12px;');
  const markup = theme(t.markup).replace('{{> app_logo}}', wordmark)
    .replace(/<re-body background-color="#f{3,6}"/i, '<re-body background-color="#eff7f5"')
    .replace(/(<re-main [^>]*border-radius=")0px/, '$118px');
  for (const [before, after] of [[t.body, body], [t.markup, markup]]) {
    if (variables(before) !== variables(after) || !after.includes(logo) ||
      t.required_variables.some(key => !after.includes(key))) throw new Error('Variable mismatch in ' + t.slug);
  }
  return { subject: t.subject, body, markup };
}
