# GumballZ TikTok Shop Manager key issuer

This issuer creates keys exclusively for GumballZ TikTok Shop Manager. The key prefix is `GumballZ-TT-`, and the app uses a dedicated Ed25519 keypair that differs from Muse AI Studio `clean-source`.

- `private-key.pem` is the signing secret. Keep it private and maintain a secure backup.
- `public-key.pem` is the verifier key; it is embedded in `src/gumballz-license.cjs`.
- `Issue-Key.cmd` prompts for the app's `GBZ-...` Machine ID, then asks for the plan: 1 = 7-day trial (free, once per machine), 2 = 30 days 199.000đ, 3 = 1 year 399.000đ, 4 = perpetual 799.000đ.
- Trial key (7 days, machine-bound): run `Issue-Trial-Key.cmd` — prompts for the Machine ID; the key only works on that machine and expires after 7 days. One trial per machine (recorded in `trials.json`). CLI: `node issue-key.cjs GBZ-WIN-XXXX-XXXX-XXXX-XXXX "Customer" 7`.
- Test key (10 minutes, machine-free): run `Issue-Test-Key.cmd` — for the admin to test the trial flow (activation, countdown, auto-lock on expiry) without waiting 2 hours. CLI: `node issue-key.cjs "*" "Admin test" 0 0 10` (arguments are days, hours, minutes — use only one of them; use `*` instead of a Machine ID for a machine-free trial/test key, which must always expire).
- Optional CLI: `node issue-key.cjs GBZ-WIN-XXXX-XXXX-XXXX-XXXX "Customer" 365`; use `0` days for perpetual.

Never regenerate a keypair after issuing customer keys unless you intend to invalidate all previously issued keys and rebuild the app with a matching public key.
