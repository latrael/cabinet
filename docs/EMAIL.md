# Email capture

Give Cabinet its own email address and forward anything to it: newsletters, links you'd otherwise email yourself, notes from your phone. Every few minutes Cabinet checks the mailbox over IMAP, files each new message into your inbox, and marks the message as read. Messages stay in the mailbox; Cabinet never deletes or moves them.

The computer running Cabinet must be on and connected to check mail. It doesn't need a public address, because Cabinet connects out to the mail server.

## Set up a Gmail address

Use a separate Gmail account just for Cabinet. Cabinet files every unread message in the mailbox it checks, so pointing it at your personal inbox would file all your mail.

1. Create a new Google account, for example `yourname.cabinet@gmail.com`.
2. In that account, turn on 2-Step Verification (**Google Account → Security → 2-Step Verification**). Google only offers app passwords once 2-Step Verification is on.
3. Create an app password at **Google Account → Security → App passwords** (or go to <https://myaccount.google.com/apppasswords>). Name it "Cabinet" and copy the 16-letter password. Google shows it once.
4. IMAP is on by default for Gmail. If you have turned it off before, turn it back on in Gmail under **Settings → See all settings → Forwarding and POP/IMAP**.
5. In Cabinet, open **Settings → Capture → Email** and fill in:
   - **Email address**: the new Gmail address. Cabinet uses it as the IMAP user name.
   - **App password**: the 16-letter password. You can paste it with or without the spaces.
   - **IMAP server** `imap.gmail.com`, **port** `993`, **SSL** on (these are the defaults).
   - **Mailbox**: `INBOX`.
   - **Check every**: 5 minutes by default.
6. Turn email capture on and click **Check now**. The status line shows when Cabinet last checked, how many emails it has filed, and the last error, if there was one.

Changes take effect without restarting Cabinet.

### Plus-address with a filter (alternative)

If you would rather not create a new account, use a plus-address on an account you already have, such as `you+cabinet@gmail.com`, and have Gmail put those messages in their own label:

1. In Gmail, create a filter for **To:** `you+cabinet@gmail.com`. Choose **Skip the Inbox** and **Apply the label** `Cabinet`.
2. Create an app password for that account as above.
3. In Cabinet, set **Mailbox** to `Cabinet` (the label name) and **Forwarding address** to `you+cabinet@gmail.com`, so the Capture page shows the address you actually forward to.

Cabinet then only reads the `Cabinet` label. Because the account is your main one, keep the app password safe and revoke it in your Google account if you stop using Cabinet.

### Other providers

Any IMAP server works. Fill in its host, port (usually 993 with SSL) and your user name and password. Fastmail, iCloud and Outlook.com all need an app-specific password.

## What each email becomes

Cabinet uses the subject as the title, without `Re:`, `Fwd:` and `Fw:` prefixes. It removes the "Forwarded message" header block, `-- ` signatures and "Sent from my iPhone" lines before reading the body. Everything is saved to the inbox with `captured_via: email`.

- **A single link** (the body is a link plus at most about 20 words): Cabinet saves the link as a link item and fetches the page in the background, as if you had pasted the URL. Any words you wrote next to the link become "Why I saved this".
- **Anything else**, such as a newsletter or a note: Cabinet saves a text item with the email's text (HTML emails are converted to Markdown, up to about 20,000 characters). It also saves up to five links from the email as their own link items and lists them under **Related** on the email item. It skips unsubscribe and preference links, "view in browser" links, share buttons, `mailto:` addresses, images and tracking pixels.
- **Attachments**: PDFs, images and audio files are saved as their own items (PDF text is extracted and audio is transcribed, as with any upload) and listed under **Related** on the email item. An email that is only an attachment becomes that attachment, titled with the subject. Images embedded in a newsletter's layout are ignored.

Each message is filed once. Cabinet remembers each message's Message-ID, so checking again, or marking the message unread, doesn't create duplicates. If a message can't be filed, Cabinet leaves it unread and tries again on the next check. After three failures it marks the message read and moves on, and the error shows in Settings.

Each check reads at most 50 unread messages. The rest are picked up on later checks.

## Privacy

- The app password is stored in your library's `.cabinet/secrets.json`, which is gitignored and never returned by the API. Settings only shows whether a password is saved. To remove it, clear the field in Settings, and revoke the app password in your Google account.
- Cabinet connects only to the IMAP server you configure, over SSL by default. It doesn't send mail.
- Filed emails are ordinary Markdown files in your library, like any other capture. Links found in emails are fetched from the computer running Cabinet so their pages can be saved.
- Anyone who knows the address can send mail that Cabinet will file. Use an address that isn't easy to guess, and don't publish it.
