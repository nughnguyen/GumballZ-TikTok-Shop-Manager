'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const privatePath = path.join(__dirname, 'private-key.pem');
const publicPath = path.join(__dirname, 'public-key.pem');
if (fs.existsSync(privatePath) || fs.existsSync(publicPath)) throw new Error('A TikTok Manager key already exists. Refusing to overwrite it.');
const pair = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
});
fs.writeFileSync(privatePath, pair.privateKey, { flag: 'wx', mode: 0o600 });
fs.writeFileSync(publicPath, pair.publicKey, { flag: 'wx' });
const licensePath = path.join(__dirname, '..', 'src', 'gumballz-license.cjs');
let source = fs.readFileSync(licensePath, 'utf8');
source = source.replace(/const PUBLIC_KEY_PEM = "(?:\\.|[^"\\])*";/, `const PUBLIC_KEY_PEM = ${JSON.stringify(pair.publicKey)};`);
fs.writeFileSync(licensePath, source, 'utf8');
console.log(`Created a new TikTok Manager Ed25519 keypair. Public key installed in ${licensePath}. Keep private-key.pem outside any distributed build.`);
