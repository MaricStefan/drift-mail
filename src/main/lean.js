// Keeps memory low. Imported first, so it takes effect before anything else loads.
import { app } from 'electron';
import { setFlagsFromString } from 'node:v8';

// Favour a small heap over peak speed: this app waits for mail far more than it computes.
setFlagsFromString('--optimize-for-size');
setFlagsFromString('--max-semi-space-size=1');
app.commandLine.appendSwitch('js-flags', '--optimize-for-size --max-semi-space-size=1');
