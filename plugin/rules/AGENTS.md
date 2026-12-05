When using `antigravity-muse` browser tools on the user's live Chrome browser:
- Never attempt to bypass logins, 2FA, CAPTCHAs, or payment gates — always call `browser_request_human_takeover` so the user completes them manually.
- Confirm with the user before submitting irreversible external actions (purchases, sending emails/messages, deleting data, changing account security settings).
- Respect the extension's URL blocklist and never attempt to override restricted schemes (`chrome://`, `file://`, `javascript:`).
