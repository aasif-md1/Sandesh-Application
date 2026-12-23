import { scope } from './drive.js';

let googleLoader;
export function loadGoogle() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return googleLoader ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => {
      if (window.google?.accounts?.oauth2) resolve();
      else { googleLoader = null; reject(new Error('network')); }
    };
    script.onerror = () => { googleLoader = null; reject(new Error('network')); };
    document.head.append(script);
  });
}

export function authorize({ clientId, offline }, email) {
  return new Promise((resolve, reject) => {
    const common = {
      client_id: clientId, scope, include_granted_scopes: false, ...(email ? { login_hint: email } : {}),
      error_callback: () => reject(new Error('popup')),
      callback: reply => {
        if (reply.error) return reject(new Error('denied'));
        if (offline && reply.code) return resolve({ code: reply.code });
        if (!reply.access_token || !reply.scope?.split(' ').includes(scope)) return reject(new Error('denied'));
        resolve({ access: reply.access_token, seconds: Number(reply.expires_in) });
      }
    };
    const oauth = window.google.accounts.oauth2;
    if (offline) oauth.initCodeClient({ ...common, ux_mode: 'popup' }).requestCode();
    else oauth.initTokenClient(common).requestAccessToken({ prompt: '' });
  });
}

export const errors = {
  cleanup: 'The test file may still be in the private Drive folder. It contains only encrypted sample data.',
  disabled: 'Google Drive API is disabled for this project. Enable it in Google Cloud and try again.',
  account: 'Choose the Gmail account you use for Sandesh.',
  denied: 'Drive access is unavailable. Check app permissions and Google Drive API setup.',
  reconnect: 'Google authorization expired. Reconnect Drive to resume.',
  popup: 'Allow the Google popup and try again in your browser.',
  empty: 'No backup found for this Sandesh account on this Drive.',
  full: 'Google Drive is full. Free up space and retry.',
  size: 'A backup part exceeds the file limit.',
  incomplete: 'The upload did not finish. Previous backups are safe.'
};
