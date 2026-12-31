// Stops the installer build when Google sign-in is missing, because updating to it would lock people out of accounts they added that way.
import { fileURLToPath } from 'node:url';
import { googleClient } from '../src/main/google.js';

if (!googleClient(fileURLToPath(new URL('../src/main/google.json', import.meta.url)))) {
  console.error('src/main/google.json is missing or incomplete. Download it from Google Cloud (Clients > your desktop client) and put it there.');
  process.exit(1);
}
