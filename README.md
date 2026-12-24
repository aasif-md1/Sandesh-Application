# Sandesh

A React, Express and Socket.IO messaging app with direct chats, public rooms and invite-only rooms. It supports encrypted text, photos and voice notes, replies, forwarding, stars, deletion, presence, unread counts and per-chat drafts in the current tab. See the [messaging design review](docs/messaging-review.md) for the product research and decisions.

## Using Sandesh

- In **New chat**, paste a contact’s `@username #code` into either direct chat field. Check the details and select **Start chat**. You can also create a private or public room or join one by invite.
- Use **Ctrl/⌘ + K** to search chats, arrow keys to move through the results and Enter to open one. Use the three dots beside a conversation to pin, mute, mark unread or archive. Archived chats stay in Archive until moved back. Muting only silences alerts. A manual unread flag is a private reminder.
- Use the message menu to reply, copy text, star or forward to a draft. Check the destination before sending, particularly for public rooms. Select the folder in the conversation header to browse stars, photos, links and voice notes. Search runs on loaded messages. Load earlier pages to extend it. Select an available quote to jump to its source.
- Hold the microphone in an empty composer to record and release to send. Slide left to discard or up to lock. Locked controls let you pause, resume, preview, discard or send. Short taps never send a note. A keyboard or screen reader activation starts locked. The recording limit is two minutes or the size limit, whichever comes first.
- Choose up to four photos or use the camera. Pasted and dropped images also open the editor. Tap a thumbnail to change its caption, draw or edit. Apply each edit with the check. Sending processes each photo separately and removes confirmed items from the editor. Keep it open if a send fails and check the chat before retrying.
- Presence uses connection events and heartbeat timeouts. A visible chat also checks recent outgoing statuses and its device queue periodically. These checks do not mark messages as read. A network outage may take several seconds to detect.
- The gear opens **Settings** and your avatar opens **Profile**. Select a conversation’s name or info icon for details, mute controls and its wallpaper. Desktop keeps the thread open beside these panels. On mobile, use the back arrow to return.
- **Settings → Wallpapers** sets the browser default. Choose a scene, doodle pattern, textured gradient, solid background or local photo and press **Apply**. Use the eye control to hide the sample messages. You can adjust intensity on photos, doodles, scenes and gradients. Individual chats can override it from **Chat info → Chat wallpaper**. Use **Use default wallpaper** there to reset. The browser default, including a custom photo, is shared across accounts on the same browser profile in local storage. Overrides are encrypted per room and account in IndexedDB and stay on that device.
- Open **Settings → Chats** to control typing indicators, message previews and Enter to send. Hiding previews controls the inbox display. The device keeps encrypted message data and short previews locally. Inbox organization and stars are encrypted per account and browser, and shared between tabs in that profile. Ordinary display settings apply to the browser. Drafts stay in tab memory and are lost on reload.

## Run locally

Use Node.js 24 LTS and npm. From the project root, run the following commands.

```sh
npm run install:all
npm run dev
```

Open [Sandesh](http://localhost:5173). The client proxies requests and Socket.IO to the API on port 5000. Use a second persistent browser profile for a second account. Private browsing discards local keys when closed. Browser tabs in the same profile share a session.

Configure `server/.env` using [the example](server/.env.example). Existing installations should keep their own file.

- `STORE=local` selects the single-process development store at `server/data/store.json`. The app creates the folder if needed. Local sessions end on server restart. Back up this file privately.
- `STORE=mongo` selects MongoDB. Set `MONGODB_URI` for the intended database. If it fails to connect, startup stops.
- With neither setting, development uses JSON. A configured MongoDB connection failure stops startup. This prevents opening a different set of accounts or encryption identities by mistake. The two stores do not synchronize.

### Gmail verification codes

1. Sandesh uses Clerk email codes. In Clerk, require email verification, enable the email code strategy for signup and sign-in, disable passwords and social sign-in, and use strict account enumeration protection. See [Clerk’s sign-in or signup guide](https://clerk.com/docs/guides/development/custom-flows/authentication/sign-in-or-up).
2. For development, keep `CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` in the ignored `server/.env.clerk`. The API shares only the publishable key with the browser. For deployment, use live server environment variables, set `CLIENT_URL` to the public HTTPS origin, and update the Clerk hostname in the content security policy in `client/index.html`. [Development instances have email limits](https://clerk.com/docs/guides/development/testing/test-emails-and-phones). The optional SMTP flow applies only to installations without Clerk keys.
3. Open [Sandesh](http://localhost:5173/). Choose a username, review your reserved chat code, enter Gmail and set a password for this browser. On an enrolled browser, choose **Sign in** and enter your username and local Sandesh password. Otherwise choose **Sign in with a Gmail code** and enter the six digits in the requesting browser. Unlock your chats with your device password or saved recovery key to enable password sign-in here.
4. The API accepts proof for five minutes. Resend becomes available after 60 seconds. The server checks a recent active Clerk session, the app origin, and the verified primary Gmail address, then retires the Clerk session before issuing its own HttpOnly cookie. In local single-process mode, restarting cancels pending verification attempts. On Vercel, MongoDB stores short-lived verification state and HTTP limits.
5. Keep the `issuedcodes` collection (or `issuedCodes` in the local development store) with database backups. The server permanently reserves new eight-digit chat codes, even if abandoned or later rotated. Existing six-digit chat codes remain valid until changed. The temporary OTP is separate from this shareable chat code.

### Verification email

During local development, preview the email in [light](http://localhost:5173/api/preview/verification-email?theme=light) or [dark](http://localhost:5173/api/preview/verification-email?theme=dark) mode. Both previews use a fixed example and send no mail. They use the local copy of `sandesh-mail.svg` by default. Append `&logo=png` or `&logo=fallback` to compare the older options.

Clerk verification emails use the public HTTPS bird PNG as a decorative background with an SVG enhancement in supporting clients and the wordmark in text. If the project domain changes, update `mailLogo` in `server/src/verification-email.js` and the saved template. Some mail clients proxy or block remote images. The SMTP alternative attaches `client/public/apple-touch-icon.png` inline. Package this file with the server when running SMTP. Clerk stores its own copy per instance. The app uses Clerk's `verification_code` template for signup, Gmail login and local password recovery. To sync changes, use the Clerk backend template API with the existing template name, delivery enabled and the fields returned by `clerkEmail()`. Preview the saved body before rollout. The dashboard's visual editor uses simplified markup and rebuilding from it can drop the inline bird logo and dark styling. Apply the HTML body separately on production when ready.

Clerk adds the environment prefix to development emails. The [production instance](https://clerk.com/docs/guides/development/deployment/production) needs a domain under your control. For the Gmail sender avatar, `client/public/sandesh-bimi.svg` is a candidate SVG Tiny PS asset with a white background and margin for circular cropping. It does not activate sender branding by itself. Follow [Google’s BIMI requirements](https://knowledge.workspace.google.com/admin/security/set-up-bimi?hl=en) for domain authentication, certificate approval and DNS.

Check all editable email layouts with `node server/scripts/brand-clerk.mjs`. After reviewing the count, use `--apply` to brand unmodified provider templates and sync the verification code template on the linked development instance. The script preserves provider actions, required variables, delivery and enabled flags. It sends no email. Gmail controls the inbox avatar independently of the HTML.

## Google Drive chat backups

1. In the Google Cloud project for the web OAuth client, enable **Google Drive API** on the standard no-charge tier. Register the exact site origin under **Google Auth Platform → Clients → Authorized JavaScript origins**. Add test accounts under Audience if the OAuth app is in testing. Only the non-sensitive `drive.appdata` scope is needed. No billing or extra storage purchase is required while within the available quota and personal Drive space.
2. For automatic renewal, provide `GOOGLE_DRIVE_CLIENT_SECRET` on the server only (Sensitive production variable on Vercel) and redeploy. Set `GOOGLE_DRIVE_CLIENT_ID` only for a different client. The client ID selects the Google project that owns the private Drive folder. Keep the same project for restore. Without a secret, authorization lasts for the current access token in the unlocked tab. Google may revoke access or require renewed consent.
3. Open **Settings → Account → Google Drive** and authorize the same Gmail account. Sandesh checks the Drive owner. Signing in to Sandesh alone never grants Drive access. The first backup runs immediately. While open and unlocked, the app batches new deliveries for a minute, retries on reconnect and checks periodically. A closed browser cannot run this job. Check the displayed status before clearing storage.
4. On another browser, sign in with the Gmail code, unlock with the saved recovery key and choose **Restore from Drive**. The account and its message index must still exist. Deleted messages and unavailable rooms are skipped. Keep the recovery key outside the backup account. Unlink lost devices.
5. The browser signs and encrypts readable messages before uploading immutable parts under 4 MiB. Missing local messages cannot be backed up. Already uploaded parts remain in Drive after chat deletion or disabling backup. The private folder counts against personal Drive storage. Remove app data in Google Drive's Manage apps settings to erase it. A downloaded offline backup remains a separate option.

Use **Test with a sample message** or open `/?drive-test` to check real Drive access separately. This creates a temporary identity, uploads one signed and encrypted sample to app data, downloads and verifies it, and attempts to remove only that file. A lost connection may leave an encrypted test file. This check does not enable backups or verify token renewal.

The server exchanges Google codes only in renewal mode. The browser retains a server-sealed, account-bound grant encrypted with its local history key. Tokens and Drive chat files are never stored in the Sandesh database. File sizes and upload times are visible to Google. Turning off backup clears this browser's grant. Revoke app access in Google Account settings to revoke the provider permission.

## Vercel test deployment

[Sandesh on Vercel](https://sandesh-chat-omega.vercel.app) uses a separate Atlas database. The Vercel project `sandesh-chat` is connected to [aasif-md1/Sandesh-Application](https://github.com/aasif-md1/Sandesh-Application). A push to `main` triggers a production deployment of the frontend and API. Keep local data, backups and secrets out of both deployment and Git.

The previous test accounts, chats and migration archives were retired. Start with **Create your account**. The first visit to the updated sign-in page clears the old encrypted messages, device keys and saved logins from that browser for this Sandesh instance. New logins are preserved. Never reimport old test stores or merge pre-cleanup Git history.

- Vercel serves `client/dist` and routes HTTP API traffic to `api/live.mjs`. The Socket.IO client uses WebSocket transport directly on `/api/live` without a trailing slash. Fluid compute can close connections after 300 seconds. The app reconnects, but interrupted history transfers may require a retry.
- The linked Vercel environment has `MONGODB_URI` from the Atlas marketplace installation, `CLIENT_URL`, `CLERK_PUBLISHABLE_KEY` and a sensitive `CLERK_SECRET_KEY`. `SANDESH_STAGE=testing` permits the development Clerk instance on this Vercel test site. It is not a production identity provider. For public release use verified domains, production keys, an updated CSP and live email configuration, and remove the testing flag.
- Run `npm test` and `npm run build` before pushing. After `git push origin main`, check that the production deployment is ready and its GitHub commit matches `git rev-parse HEAD`. Verify `/api/health` and `/api/config` on the live site.
- For a manual deployment if Git integration is unavailable, run `node scripts/stage-vercel.mjs` followed by `vercel deploy --cwd .sandesh-deploy/site --prod` from the linked repository. This publishes the local staged copy directly.
- For a local integration run, set `SANDESH_CLUSTER=1` for `npm --prefix server run test:mongo`. This uses two test processes, a disposable replica set and a mail stub. It does not access the Vercel database.

## Upgrading an existing installation

1. Back up the database outside Git. Older versions tracked the local JSON file. **Untracking it does not erase earlier Git history or copies.** If it was pushed or shared, treat its contents as exposed. Restrict repository access, review prior access and coordinate any history cleanup with collaborators. Protect backups too. On a different checkout, back up the file before pulling a change that untracks it.
2. Have the recovery key ready before upgrading. Earlier sessions cannot be reused. Existing verified Gmail users sign in by code at their registered Gmail address. Older password users should choose **Sign in → Sign in with a Gmail code → Link old account** with their registered Gmail. For an old non-Gmail password account, use **Sign in → Sign in with a Gmail code → Link old account** and verify a personal Gmail address before creating a new account. The server checks the old Sandesh password once, keeps the same account and removes its old bcrypt hash on successful linking. Until then, the old hash remains for migration. Never enter your Google password into Sandesh. Change any reused passwords on other sites.
3. Legacy Google identities were collected without trustworthy verification. Their old IDs are ignored. Accounts created solely by that flow require manual recovery after independent proof of ownership. Never bind a new login using just the old email field.
4. Review existing memberships and profile changes if an earlier version was reachable by other people. Legacy external photos are no longer loaded. See the history migration below before reopening the service.

## End-to-end encryption

The first time you sign in after this update, **save your recovery key** in a password manager or another private location. A downloaded recovery file contains the key in plain text. Protect the file and remove unprotected copies. Do not send this key through chat. Each user sets up their own identity. A conversation pauses sending until everyone has set up encryption.

- **Keep chats unlocked on this browser** is on by default. After the first password unlock, reopening Sandesh in the same browser profile restores access while the original seven-day server session remains valid. Anyone with access to this profile may see chats during that time. On a shared computer, uncheck the box to limit resume to a same-tab refresh and sign out before leaving.
- A sealed recovery code in IndexedDB is bound to the authenticated session, account, non-exportable browser key, password vault and lock revision. With the box unchecked it is kept in tab storage instead. Lock or sign-out clears the saved unlock. Signing out keeps the password-protected local key. Change this browser's password in **Settings → Account**.
- **Forgot password?** sends a code to the registered Gmail address. After verification, an enrolled browser can set a replacement password without changing the chat identity. New browsers, cleared storage, expired or revoked enrollments and browsers that have never unlocked under this version require the saved recovery key. Other browsers keep their own passwords.
- Sandesh wraps a random sign-in credential locally using the password. The server stores its hash and an encrypted copy of the recovery code. A separate non-exportable AES key in IndexedDB opens that copy only when the matching ciphertext is returned after Gmail reset verification. Keep the browser profile private. No new Sandesh password is sent to the server. Browser credentials last up to 90 days from enrollment, are revoked by **Sign out everywhere**, and in local JSON mode are also lost on API restart. Ordinary sign-out retains them.
- A username and chat code let someone start a DM. These details cannot unlock messages. Before sensitive conversations, compare the safety numbers under **Chat info → Verify safety numbers** in person or on a trusted call. The browser remembers public keys on first use and blocks unexpected changes. A new browser must establish trust again.
- New text, captions, photos, voice notes and replies are signed and encrypted before upload in DMs and both room types. Public rooms are open to signed-in users who have set up encryption. A new member gets future messages only. Members can retain previous copies after leaving. Private room invites are visible to the admin and rotate on departure. Rooms support up to 256 members.
- **Keep the browser profile and site data.** The recovery key restores the account identity and eligible pre-ratchet history. New devices can get past messages through an approved history transfer. Clearing storage, browser eviction or changing the site origin can permanently lose access. Check **Settings → Account → Linked browsers** and unlink old devices before retiring them. Each account supports five browsers. Unlinking stops future deliveries. It cannot erase copies or protect a stolen account private key. Sign out everywhere as well if a browser is lost.
- Room names, profiles, avatars, membership, device IDs, message sizes, times, reply references, typing, presence and read state are visible to the service. The account email is visible to the service.

### Delivery and device storage

Update every browser before testing. For messages sent after this release, the server queues ciphertext for the sender and the other browsers linked at send time. Real-time notifications contain identifiers. Each browser pulls the queue when connected, verifies the envelope and reads back its encrypted IndexedDB copy before confirming delivery. The registered browser credential authorizes its own receipts. A read indicator never confirms delivery.

The last receipt removes the encrypted payload and per-device key packets from the live message record. The remaining index holds IDs, sender, room, times, reply links, delivery state and the signature used to locate authenticated local content. A disconnected browser or failed write leaves delivery pending without an expiry. Leaving a room or unlinking a browser releases its outstanding deliveries. These rules do not bulk-delete older messages, provider snapshots or files on other devices.

### Message status

Hold a message on a touchscreen or select its timestamp for actions and the status label. An outlined envelope above the time means sent. The same envelope fills with teal when at least one device for each original recipient saves a copy. The flap opens when each recipient also confirms the decrypted bubble was visible in a focused conversation. This does not prove that a person read the text. Personal messages use a bookmark.

For new messages, the server tracks which recipient account IDs still owe each confirmation. Only the sender receives the aggregate status. With **Hide my activity** enabled, viewed confirmations are suppressed. Older clients, users who leave and hidden activity can keep a status from advancing. Opening the conversation, marking the inbox as read or unlinking a device cannot advance the sender's status by themselves. Earlier history is not retroactively marked read.

In **Settings → Account**, request persistent storage where available. Keep your browser profile and transfer chats before switching devices. For a second copy, download an encrypted backup of readable v2 messages in accessible chats (32 MB file limit). Store the recovery key separately. Restore in the same account with the room index still available. The file cannot recover a deleted account. Existing copies and deleted messages are skipped. A downloaded file can outlive later deletions. Access to the account private key and file can expose its history.

**Hide my activity** hides online, last seen and typing from other users. The service still processes connections. **Auto-lock** is optional and locks all Sandesh tabs in this browser profile after five minutes idle, including time while the browser is closed. Locking closes chat views and clears drafts. It does not sign out other tabs or replace a device screen lock.

### How new messages work

[OpenPGP.js](https://docs.openpgpjs.org/) creates an account identity with Ed25519 and X25519. A random 256-bit recovery key protects the identity backup with AES-GCM. The browser stores a separate AES-GCM encrypted recovery code per account in IndexedDB, with a random salt and IV. A non-exportable key is derived locally using PBKDF2-SHA-256 with 600,000 iterations. Use a long, unique passphrase. The device password protects that copy of the recovery key. It does not replace OS security or protect an unlocked tab, compromised browser, or independently stored local history keys. Device registrations and removals require account signatures tied to the current login. A signed batch of 32 public one-time keys enables offline setup. If a browser runs out, it must reconnect to replenish keys.

[Olm via vodozemac](https://github.com/matrix-org/vodozemac) provides pairwise Double Ratchet sessions per room and browser using the [WASM bindings](https://github.com/dTelecom/vodozemac-wasm). Sandesh uses its own message format and cannot exchange messages with Signal or WhatsApp. Each message has a fresh AES-256-GCM key delivered through the ratchets to the other linked browsers, including the sender’s other browsers. The signed envelope binds the sender, room, message ID, reply, sending device, recipient packets and ciphertext. The server checks signatures and the full current device roster. It rejects plaintext and v1 sends. The client retains read support for signed v1 messages.

A Web Lock serializes tabs. IndexedDB commits encrypted local content and updated session state together before delivery or display. Separate non-exportable browser keys protect those copies. The sender reads its own local copy. The recovery backup contains no ratchet state. Forward secrecy protects previously processed transport messages against later key exposure. Pending messages, retained skipped keys, saved local copies and backups have different exposure. See [Double Ratchet security properties](https://signal.org/docs/specifications/doubleratchet/). A compromised device, browser profile or modified web application can expose readable history. Verify first-use identities and membership. This integration needs independent review before sensitive production use.

### Transfer chats to another phone or browser

1. Keep the original browser profile intact and open Sandesh. Use the same service on the second device, sign in and unlock with your saved recovery key. Unlocking a new browser links it for **future** messages even if you skip history sync.
2. A newly linked browser shows an eight-digit code for three minutes. Enter it in the prompt on the original device and approve there only if you personally initiated the transfer. The code confirms the request. It is not a password or an encryption key.
3. Keep both devices connected until completion. Check important messages before retiring the original browser. To retry, open **Settings → Account → Sync history to this device** on the receiving browser. If some messages were unavailable, repeat from a linked device with those copies. Interrupted transfers keep committed batches. Retrying scans history again and skips saving duplicates.
4. A transfer covers readable Double Ratchet messages, captions, reply content, photos and voice notes in currently accessible rooms. Deleted rows and messages already addressed to the receiver are excluded. Earlier archives still use the existing recovery path. Without a linked device that can open a past ratcheted message, the recovery key alone cannot restore it. Inbox preferences, wallpapers, contact trust decisions and drafts stay local.

The design takes inspiration from [WhatsApp's device-to-device history transfer](https://engineering.fb.com/2021/07/14/security/whatsapp-multi-device/). Each transfer uses fresh [Web Crypto](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey) P-256 ECDH keys, HKDF-SHA-256 and AES-256-GCM. The account signs the request and response and authorizes each operation for the current login. Authenticated data binds both ephemeral public keys, device identifiers, account, request ID, sequence and final marker. No device ratchet, message key or local storage key is copied. The receiving device trusts the approved source for the exported content, encrypts copies locally and matches the signature and local message context after delivery. Pending envelopes are verified before display. Verify safety numbers again on the new browser.

The relay keeps one active transfer per account. Cluster mode uses an atomic MongoDB sequence lock and Socket.IO acknowledgements across workers. Local mode uses one server process. The server can observe device IDs, transfer timing and sizes. A disconnect, server restart, prolonged inactivity, quota exhaustion or the 30-minute transfer limit can interrupt sync. The MongoDB adapter stores encrypted events temporarily with a 90-second TTL index. Expired records are cleaned up asynchronously. Both devices remain responsible for protecting their own stored copies.

### Protect existing history

Stop writers and make a private backup first. Run from the server folder with the same environment and OS account as the service. Choose the commands for the intended store. A dry run reads and checks existing escrowed archives. Only add `--apply` after checking the counts.

```sh
node src/migrate.js
node src/migrate.js --apply
node src/migrate.js --local
node src/migrate.js --local --apply
```

MongoDB uses `MONGODB_URI` and JSON uses `LOCAL_STORE_PATH` or `server/data/store.json`. Both stores are independent. Migration creates and verifies an encrypted snapshot before writes, protects each legacy message with AES-256-GCM, replaces previews and checks original IDs and payloads. It skips existing ciphertext, archives and deletion markers. If interrupted, leave writers stopped, preserve every snapshot and re-run the check before resuming. The script loads the collections into memory.

On Windows, preserve **server/data/history.dpapi** and the original [Windows user profile](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.dataprotectionscope) including its DPAPI keys. Test recovery before moving the service. For fresh deployments a secret manager can supply `HISTORY_KEY` with 32 random bytes encoded in base64. Never override a key used by existing archives. Preserve the original names of encrypted files under `server/data/backups` or the adjacent backups folder for a custom JSON path. Their names authenticate the snapshot. The JSON snapshot covers the local store. MongoDB snapshots cover rooms and messages only. Back up accounts separately. For an isolated recovery, use `recover` from `server/src/history.js` with the file contents as UTF-8 and the filename without `.enc` as associated data. Parse the resulting bytes as JSON or MongoDB extended JSON respectively. Restore into an isolated store and compare IDs before any cutover.

Historical forward secrecy cannot be added retrospectively. Until every user on the migration roster has enrolled, the server can unwrap migrated archive keys for authorized members. Once everyone has enrolled, the next authorized read replaces the live server wrapper with public-key encryption for those accounts. Empty rosters remain locked. Snapshots still require server key protection. Earlier Git versions and external copies are unaffected.

## Hosting

- For production, set `NODE_ENV=production`, `STORE=mongo`, `MONGODB_URI` and an HTTPS `CLIENT_URL` matching the web origin. Protect database credentials, enable database access controls and encryption at rest, and keep database files and backups outside the web root.
- Run `npm run build` and serve **only** `client/dist`. Run `npm --prefix server start` behind a TLS reverse proxy. Forward `/api` and `/socket.io` on the same origin, including WebSocket upgrades, cookies and the original Origin header. Set security headers at the web server, including `Content-Security-Policy: frame-ancestors 'none'`. Serve the bundled WASM asset with MIME type `application/wasm` and allow `wasm-unsafe-eval` for WebAssembly in the script policy. The app needs IndexedDB, Web Locks and Web Crypto. Never expose Vite or the API port directly to the Internet.
- Sessions expire after seven days. The browser holds an HttpOnly, SameSite=Strict cookie with Secure enabled in production. Session identifiers are hashed on the server. The hosted deployment shares session revocation, live room events and HTTP limits using MongoDB. Socket rate limits apply per worker. Configure trusted proxy handling for the actual network before deployment. Otherwise clients behind one proxy may share a rate limit. Enforce connection, upload and storage quotas at the edge.
- The browser resizes and re-encodes chat photos as JPEG before encryption. Recipients validate the decrypted content locally. The service checks ciphertext size and recipient information and cannot inspect encrypted photos. Avatars remain separate and are validated and re-encoded by the server. Set retention, rate, storage and connection limits at the edge.

## Verification

```sh
npm test
npm --prefix server run test:mongo
npm run build
npm audit
npm --prefix client audit
npm --prefix server audit
```

The first test command uses a temporary JSON file. The MongoDB suite starts a disposable database and may download a MongoDB binary on first run. Install both client and server dependencies before testing. Both suites run the client encryption code with generated test accounts and an ephemeral port. They cover authentication, cookie flags, direct and room permissions, code rotation, photos, cross-room replies, read state, deletion, browser password sealing, legacy account linking, session revocation, encrypted round trips, tampering, recovery, reordered packets, device removal, approved history transfer, interrupted or modified transfers, photo and voice sync, per-room wallpapers, replay rejection, archive migration and membership changes. The voice component fixture at `/test/voice.html` on the local Vite dev server uses a generated audio stream to test pause, resume, preview and playback without opening a microphone. It is excluded from the production build. The disposable test child captures email in memory over private IPC. No Google sign-in or real delivery is used. The tests check browser binding, expiry, resend limits, wrong codes, linking and code rotation.
