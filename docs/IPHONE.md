# Cabinet on your iPhone

Three Apple Shortcuts send things to Cabinet from your phone, and the web app can sit on your Home Screen like an app. Everything goes to `POST /api/capture` on your Cabinet server, authenticated with a device token.

The quickest way to set this up is **Settings → Capture** in Cabinet. It shows the same steps as this page, with your address and token already filled in and a copy button next to every value, plus a QR code to open the page on your phone. This page uses placeholders:

| Placeholder | What to use |
| --- | --- |
| `<base>` | The address your phone reaches Cabinet at, e.g. `https://cabinet.<tailnet>.ts.net` (see [HTTPS with Tailscale](#https-with-tailscale)) |
| `<token>` | A device token from **Settings → Capture → Devices** (starts with `cabd_`) |

Device tokens can only save to Cabinet. Make one per device and revoke it there if you lose the phone. A token is shown once; if you lose it, make a new one.

## Before you start

1. Cabinet runs on a machine your phone can reach. On a home server, that is usually over Tailscale: install the Tailscale app on the iPhone and sign in to the same tailnet.
2. Open `<base>` in Safari on the phone and sign in with your passphrase, to check the address works.
3. In Cabinet, go to **Settings → Capture**, add a device named “iPhone” and copy its token.

## HTTPS with Tailscale

Shortcuts and Safari behave best over HTTPS (some iOS features, like the clipboard and Home Screen apps, want a secure page). `tailscale serve` gives the box an HTTPS address on its MagicDNS name with a real certificate, without opening any port to the internet:

```sh
# on the box running Cabinet (port 4747 by default)
sudo tailscale serve --bg 4747
tailscale serve status   # shows https://<box>.<tailnet>.ts.net
```

HTTPS certificates must be enabled for your tailnet (Tailscale admin console → DNS → HTTPS Certificates). Use the `https://<box>.<tailnet>.ts.net` address as `<base>`. Plain `http://<box>:4747` also works with Shortcuts if you skip this, but Safari will treat the web app as insecure.

`tailscale serve` connects to Cabinet on the box's own loopback address, so Cabinet doesn't have to listen on the network for this (only for the plain `http://<box>:4747` address). Requests still carry the `ts.net` name, so Cabinet treats browsers as remote: set a passphrase to sign in. Device tokens work either way.

## The Idempotency-Key

Cabinet accepts an `Idempotency-Key` header: if a request with the same key arrives twice, the second returns the first item instead of saving a copy. The key must look like a UUID (`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`).

Shortcuts has no UUID action, so the recipes build one from the current time with **Format Date** and this custom format:

```text
yyyyMMdd-HHmm-ssSS-SSS0-000000000000
```

That gives something like `20261218-1430-0512-5120-000000000000`: digits only, UUID-shaped, and unique to the millisecond. The header is optional; links are also deduplicated by URL on the server.

## “Save to Cabinet” (Share Sheet)

Saves links (YouTube included), text, screenshots, photos, PDFs and files from any app's Share Sheet. One item at a time.

In the Shortcuts app, tap **+**, then add these actions (search for each by the name in bold):

1. Name the shortcut `Save to Cabinet`. Tap the **ⓘ** button and turn on **Show in Share Sheet**. The first action becomes **Receive … input from Share Sheet**: tap the input types and choose **Images, Media, PDFs, Files, Text, URLs**. Leave *Safari web pages* off, so Safari passes the link rather than the page. Set **If there's no input** to **Get Clipboard**.
2. **Format Date**: Date **Current Date**, Date Format **Custom**, Format String `yyyyMMdd-HHmm-ssSS-SSS0-000000000000`.
3. **Get Type** of **Shortcut Input**.
4. **If** **Type** **is** `Text`. Inside it:
   - **Get Contents of URL**, URL `<base>/api/capture`. Tap the arrow to show more:
     - Method: **POST**
     - Headers: `Authorization` = `Bearer <token>`, and `Idempotency-Key` = the **Formatted Date** variable
     - Request Body: **JSON**, with a **Text** field `text` = **Shortcut Input**
5. In **Otherwise**, add a second **If** **Type** **is** `URL`. Inside it, duplicate the **Get Contents of URL** above (touch and hold it, **Duplicate**, drag it here) and change the JSON field's key to `url`.
6. In the inner **Otherwise**, duplicate it again and change Request Body to **Form**, with a **File** field `file` = **Shortcut Input**. Leave both **End If** actions where they are.
7. **Get Dictionary Value**: Get **Value** for `item.title` in **If Result**.
8. **If** **Dictionary Value** **has any value**: **Show Notification**, title `Saved`, body **Dictionary Value**. **Otherwise**: **Show Notification**, title `Not saved`, body **If Result** (Cabinet's error message). **End If**.

Text that is just a link is saved as a link, so links shared as text (some apps do this) work too.

## “Cabinet thought” (dictation)

For the Action Button, Siri (“Cabinet thought”) or a Home Screen icon. Uses iOS dictation, so it is fast; for long rambles use the voice memo instead.

1. Name it `Cabinet thought`.
2. **Dictate Text**. Set **Stop Listening** to **After Pause** (or **On Tap** for longer thoughts).
3. **Format Date**, as above.
4. **Get Contents of URL**: URL `<base>/api/capture`, Method **POST**, headers `Authorization` = `Bearer <token>` and `Idempotency-Key` = **Formatted Date**. Request Body **JSON** with two **Text** fields: `text` = **Dictated Text**, `kind` = `thought`.
5. **Get Dictionary Value** for `item.title` in **Contents of URL**, then the same **If / Show Notification** as step 8 above, using **Contents of URL** in the Otherwise branch.

To put it on the Action Button: **Settings → Action Button**, swipe to **Shortcut**, choose **Cabinet thought**. For a Home Screen icon: in Shortcuts, touch and hold it, **Share**, **Add to Home Screen**.

## “Cabinet voice memo” (recording)

For longer recordings. The audio is uploaded and transcribed on the Cabinet box with whisper.cpp (see [TELEGRAM.md](TELEGRAM.md#local-transcription) for installing it).

1. Name it `Cabinet voice memo`.
2. **Record Audio**: Audio Quality **Normal**, Start Recording **Immediately**, Finish Recording **On Tap**.
3. **Format Date**, as above.
4. **Get Contents of URL**: URL `<base>/api/capture`, Method **POST**, the same two headers, Request Body **Form** with a **File** field `file` = **Recorded Audio**.
5. The same **Get Dictionary Value** and notification steps, using **Contents of URL**.

## Test from a computer

If this works, the address and token are right and any problem is in the Shortcut:

```sh
curl -X POST <base>/api/capture \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"url": "https://example.com"}'

# a file (photo, PDF, audio)
curl -X POST <base>/api/capture -H 'Authorization: Bearer <token>' -F 'file=@photo.jpg'

# a thought
curl -X POST <base>/api/capture -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' -d '{"text": "An idea", "kind": "thought"}'
```

A `201` (or `200` for a duplicate) with the item as JSON means it saved. `401` means the token is wrong or revoked; `400 Idempotency-Key must be a UUID` means the date format is off.

## Add Cabinet to your Home Screen

1. Open `<base>` in **Safari** and sign in.
2. Tap **Share**, then **Add to Home Screen**, then **Add**.

Cabinet then opens full screen from its own icon, like an app. Use the HTTPS address from `tailscale serve`; iOS keeps Home Screen apps signed in more reliably on a secure address.

## Troubleshooting

- **“Not saved” with “Unauthorized”**: the token is wrong or was revoked. Make a new device token and paste it again (keep the `Bearer ` prefix and the space).
- **The Shortcut hangs, then fails**: the phone can't reach `<base>`. Check the Tailscale app is connected, and open `<base>` in Safari.
- **The shortcut isn't in the Share Sheet**: check **Show in Share Sheet** is on and the input types include what you're sharing. Scroll to the end of the Share Sheet's action list and tap **Edit Actions** to add it to Favorites.
- **Several photos at once**: the recipe saves one item per run. Share them one at a time.
