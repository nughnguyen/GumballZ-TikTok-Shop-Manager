# GumballZ TikTok Shop Manager key issuer

This issuer creates keys exclusively for GumballZ TikTok Shop Manager. The key prefix is `GumballZ-TT-`, and the app uses a dedicated Ed25519 keypair that differs from Muse AI Studio `clean-source`.

- `private-key.pem` is the signing secret. Keep it private and maintain a secure backup.
- `public-key.pem` is the verifier key; it is embedded in `src/gumballz-license.cjs`.
- `Issue-Key.cmd` prompts for the app's `GBZ-...` Machine ID and creates a perpetual license by default.
- Trial key (2 hours, machine-free): run `Issue-Trial-Key.cmd` — no Machine ID needed; the key works on any machine for 2 hours, then expires by itself. CLI: `node issue-key.cjs "*" "Customer" 0 2`.
- Test key (10 minutes, machine-free): run `Issue-Test-Key.cmd` — for the admin to test the trial flow (activation, countdown, auto-lock on expiry) without waiting 2 hours. CLI: `node issue-key.cjs "*" "Admin test" 0 0 10` (arguments are days, hours, minutes — use only one of them; use `*` instead of a Machine ID for a machine-free trial/test key, which must always expire).
- Optional CLI: `node issue-key.cjs GBZ-WIN-XXXX-XXXX-XXXX-XXXX "Customer" 365`; use `0` days for perpetual.

Never regenerate a keypair after issuing customer keys unless you intend to invalidate all previously issued keys and rebuild the app with a matching public key.
