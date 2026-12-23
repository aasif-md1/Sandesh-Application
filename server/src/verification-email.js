// The dev sender has no asset host until a Clerk application logo is set.
// For that case keep the transparent mark inside the email. Each cell represents
// the alpha-weighted average of 4x4 pixels from apple-touch-icon.png, preserving
// edge coverage rather than rounding the outline to solid squares.
const pixels = `
.............................................
........................24542................
.....................28eDDDDDd81.............
....................7DDDDDDDDDDe7............
...................aDDDDDDDDDDDDDb1..........
..................9DDDDDDDDDDDDDDDc1.........
.................3DDDDDDd65bDDDDDDDb.........
.................aDDDDDe2...cDDDDDDD7........
.................dDDDDD9....7DDDDDDDD2.......
.................eDDDDD6....6DDDDDDDDb.......
.................bDDDDe1....bDDDDDDDDD3......
.................6DDDe4....7DDDDDDDDDDa......
..................ae81..26cDDDDDDDDDDDD2.....
..................11..1aDDDDDDDDDDDDDDD7.....
.................1de81aDDDDDDDDDDDDDDDDc.....
.................7Dd713889adDDDDDDDDDDDD1....
.................85..fhhhf..27dDDDDDDDDD4....
.................fkorTTTTTsoj..6eDDDDDDD8....
...............hoTTTTTTTTTTTTrj.2cDDDDDDa....
.............goTTTTTTTTTTTTTTTTof1cDDDDDc....
............lsTTTTTTTTTTTTTTTTTTqf1dDDDDe....
..........fpTTTTTTTTTTTTTTTTTTTTTp.4DDDDD....
.........grTTTTTTTTTTTTTTTTTTTTTTTl.aDDDD1...
........gsTTTTTTTTTTTTTTTTTTTTTTTTHu3DDDD1...
.......frTTTTTTTTTTTTTTTTTTTTTTTTTLB.cDDD1...
.......pTTTTTTTTTTTTTTTTTTTTTTTTTJMH.7DDD....
......lTTTTTTTTTTTTTTTTTTTTTTTTTTLMMy3DDe....
.....gTTTTTTTTTTTTTTTTTTTTTTTTTTKMMMC.DDc....
.....nTTTTTTTTTTTTTTTTTTTTTTTTTJMMMMG.dDa....
....fTTTTTTTTTTTTTTTTTTTTTTTTTKMMMMMM.bD7....
....lTTTTTTTTTTTTTTTTTTTTTTTILMMMMMMMuaD4....
....pTTTTTTTTTTTTTTTTTTTTQJLMMMMMMMMMube.....
....sTTTTTQONDDDNe9knsKKLMMMMMMMMMMMM.b9.....
...fTTTTQODDDDDe71vCMMMMMMMMMMMMMMMMG.d3.....
...fTTTQDDDDDe71uBMMMMMMMMMMMMMMMMMMt.a......
...fTTQDDDDe81.yHMMMMMMMMMMMMMMMMMMMy11......
....TTNDDDb2.utMMMMMMMMMMMMMMMMMMMMG.........
....rPDDe5..xHMMMMMMMMMMMMMMMMMMMMMz.........
....pNDb1..AMMMMMMMMMMMMMMMMMMMMMMt..........
....mD7...CMMMMMMMMMMMMMMMMMMMMMMEu..........
....43...tMMMMMMMMMMMMMMMMMMMMMMC............
........zHMMMMMMMMMMMMMMMMMMMMFx.............
..........wzCEHMMMMMMMMMMMMFBw...............
................vwxxyyyxwv...................
.............................................
`.trim().split('\n');

const palette = { D: '#007978', T: '#00b89e', M: '#6cde9c' };
for (const [keys, rgb] of [
  ['123456789abcde', '0,121,120'],
  ['fghijklmnopqrs', '0,184,158'],
  ['uvwxyzABCtEFGH', '108,222,156']
]) {
  [...keys].forEach((key, index) => {
    palette[key] = `rgba(${rgb},${((index + 1) / 15).toFixed(2)})`;
  });
}
// Opaque transitions where two parts of the bird meet.
Object.assign(palette, {
  I: '#16c09e', J: '#2bc79d', K: '#41cf9d', L: '#56d69c',
  N: '#008680', O: '#009287', P: '#009f8f', Q: '#00ab96'
});
const table = 'role="presentation" border="0" cellpadding="0" cellspacing="0"';
const fallback = `<table ${table} aria-hidden="true" width="45" style="width:45px;table-layout:fixed;border-collapse:collapse;font-size:0;line-height:0">
  <tr height="1">${'<td width="1"></td>'.repeat(45)}</tr>${
    pixels.slice(1).map(row => '<tr height="1">' + row.match(/(.)\1*/g).map(run => {
      const color = palette[run[0]];
      const background = !color ? '' : color.startsWith('#')
        ? ` bgcolor="${color}"` : ` style="background-color:${color}"`;
      return `<td colspan="${run.length}"${background}></td>`;
    }).join('') + '</tr>').join('')
  }</table>`;

export const subject = 'Your Sandesh verification code';
const intro = 'Enter this code in Sandesh within 5 minutes.';
const warning = 'Never share this code. Sandesh will never ask for it in a chat or over a call.';
const unsolicited = 'If you didn’t request a code, you can safely ignore this email.';

const logoImage = source =>
  `<img src="${source}" width="45" height="45" alt="" role="presentation" style="display:block;width:45px;height:45px;border:0;outline:none;color:transparent;font-size:0;line-height:0">`;
// A linked SVG is served at a stable HTTPS URL. Gmail removes inline SVG.
const mailLogo = 'https://sandesh-chat-omega.vercel.app/sandesh-mail.svg';
// A decorative background reserves the same space without a broken-image
// placeholder while Gmail's proxy downloads the mark. The name remains text.
const vectorMark = url =>
  `<span aria-hidden="true" style="display:block;width:45px;height:45px;background-image:url('${url}');background-repeat:no-repeat;background-position:center;background-size:45px 45px"></span>`;
const clerkMark = vectorMark('https://sandesh-chat-omega.vercel.app/apple-touch-icon.png')
  .replace('<span ', '<span class="sandesh-logo" ');

function render(code, logo, requestTime = '') {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><title>${subject}</title>
<style>
${logo === clerkMark ? '@supports (background-image:url("logo.svg")) { .sandesh-logo { background-image:url(' + mailLogo + ')!important } }' : ''}
@media (prefers-color-scheme:dark){
  .page{background:#0e1c20!important}
  .card{background:#15292d!important;border-color:#2b4549!important}
  .title{color:#f0fbfa!important}
  .copy{color:#c3d8d9!important}
  .digits{color:#9aefce!important;background:#103e41!important;border-color:#23635f!important}
  .fine{color:#abc6c7!important;border-color:#315054!important}
}
</style></head>
<body class="page" style="margin:0;padding:0;background:#eff6f5">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Use your six-digit code within 5 minutes. Keep it private.</div>
<table ${table} width="100%" class="page" bgcolor="#eff6f5">
<tr><td align="center" style="padding:24px 12px">
<table ${table} width="100%" class="card" bgcolor="#ffffff" style="max-width:470px;border:1px solid #dceae7;border-radius:20px;font-family:Arial,Helvetica,sans-serif">
<tr><td align="center" style="padding:28px 20px 0">
  <table ${table} align="center"><tr>
    <td width="45" valign="middle">${logo}</td>
    <td class="title" valign="middle" style="font:700 25px/32px Arial,Helvetica,sans-serif;letter-spacing:-1px;padding-left:7px;color:#123b3b">Sandesh</td>
  </tr></table>
</td></tr>
<tr><td align="center" style="padding:24px 22px 26px">
  <h1 class="title" style="font-size:23px;line-height:30px;color:#123032;letter-spacing:-.6px;margin:0 0 9px">Your verification code</h1>
  <p class="copy" style="margin:0;color:#476164;font-size:15px;line-height:23px">${intro}</p>
  <table ${table} width="100%" style="max-width:326px;margin:22px auto"><tr>
    <td align="center" class="digits" bgcolor="#e1f7f1" dir="ltr" style="border:1px solid #bceade;border-radius:14px;padding:17px 0 17px 6px;color:#006462;font:bold 34px/44px 'Courier New',monospace;letter-spacing:6px;white-space:nowrap">${code}</td>
  </tr></table>
  <p class="copy" style="font-size:14px;line-height:21px;color:#476164;margin:0 auto;max-width:322px"><strong>Never share this code.</strong> Sandesh will never ask for it in a chat or over a call.</p>
</td></tr>
<tr><td style="padding:0 24px 23px" align="center">
  <div class="fine" style="border-top:1px solid #e0eeeb;padding-top:18px;color:#577174;font-size:13px;line-height:20px">
    ${requestTime ? '<div style="margin-bottom:6px">Requested on ' + requestTime + '</div>' : ''}
    ${unsolicited}
  </div>
</td></tr>
</table></td></tr></table></body></html>`;
}

export function verificationEmail(otp) {
  if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) throw new Error('Invalid verification code');
  return { subject, html: render(otp, logoImage('cid:sandesh-mark@local')), text: `Your Sandesh verification code is ${otp}. ${intro} ${warning} ${unsolicited}` };
}

export function previewEmail(useImage = false) {
  const mark = useImage === 'fallback' ? fallback : useImage ? logoImage('/apple-touch-icon.png') : vectorMark('/sandesh-mail.svg');
  return render('042816', mark, '23 Dec 2026, 5:00 PM IST');
}

export function clerkEmail() {
  const body = render('{{otp_code}}', clerkMark, '{{requested_at}}');
  // Clerk uses HTML for delivery and Revolvapp markup for its dashboard editor.
  const markup = `<re-html><re-head><re-title>${subject}</re-title></re-head>
<re-body background-color="#eff6f5" padding="24px 12px">
<re-preheader>Use your six-digit code within 5 minutes. Keep it private.</re-preheader>
<re-main background-color="#ffffff" border-radius="20px" width="470px">
<re-block padding="28px 22px 22px" align="center">
<re-text align="center" color="#123b3b" font-size="25px">${clerkMark}<b>Sandesh</b></re-text>
<re-heading level="h1" margin="24px 0 9px" font-size="23px" color="#123032" align="center">Your verification code</re-heading>
<re-text align="center" font-size="15px" color="#476164">${intro}</re-text>
</re-block>
<re-block background-color="#e1f7f1" border-radius="14px" padding="17px 0">
<re-text align="center" color="#006462" font-size="34px"><b>{{otp_code}}</b></re-text>
</re-block>
<re-block padding="22px">
<re-text align="center" font-size="14px" color="#476164">${warning}</re-text>
<re-divider height="1px" background-color="#e0eeeb" margin="18px 0"></re-divider>
<re-text align="center" color="#577174" font-size="13px">Requested on {{requested_at}}<br>${unsolicited}</re-text>
</re-block></re-main></re-body></re-html>`;
  return { subject, markup, body };
}
