# GumballZ TikTok Shop Manager key issuer

This issuer creates keys exclusively for GumballZ TikTok Shop Manager. The key prefix is `GumballZ-TT-`, and the app uses a dedicated Ed25519 keypair that differs from Muse AI Studio `clean-source`.

- `private-key.pem` is the signing secret. Keep it private and maintain a secure backup.
- `public-key.pem` is the verifier key; it is embedded in `src/gumballz-license.cjs`.
- `Issue-Key.cmd` prompts for the app's `GBZ-...` Machine ID and creates a perpetual license by default.
- Trial key (2 hours): run `Issue-Trial-Key.cmd`, enter the customer's Machine ID, and the key expires by itself after 2 hours — the app locks itself back to the activation screen when it expires, and stops scheduled posts. CLI equivalent: `node issue-key.cjs GBZ-WIN-XXXX-XXXX-XXXX-XXXX "Customer" 0 2` (4th argument is days, 5th is hours; use only one of them).
- Optional CLI: `node issue-key.cjs GBZ-WIN-XXXX-XXXX-XXXX-XXXX "Customer" 365`; use `0` days for perpetual.

Never regenerate a keypair after issuing customer keys unless you intend to invalidate all previously issued keys and rebuild the app with a matching public key.
