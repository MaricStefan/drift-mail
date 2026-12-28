// Opens the app with two sample mailboxes on local servers. No real account needed.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electron from 'electron';
import { demoMail } from '../test/samples.js';

const profile = mkdtempSync(join(tmpdir(), 'drift-demo-'));
const { accounts, close } = await demoMail();
const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, DRIFT_DEMO: JSON.stringify({ profile, accounts }) } });
child.on('exit', () => {
  close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  process.exit();
});
