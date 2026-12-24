import { remembersBrowser, rememberBrowserChoice } from './tabSession.js';

export default function RememberBrowser({ disabled }) {
  return <label className="key-saved remember-browser">
    <input type="checkbox" disabled={disabled} defaultChecked={remembersBrowser()}
      onChange={event => rememberBrowserChoice(event.target.checked)} />
    Keep chats unlocked on this browser
  </label>;
}
