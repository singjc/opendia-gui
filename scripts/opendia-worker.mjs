#!/usr/bin/env node
/** Command line of opendia-worker; the logic is in opendia-worker-lib.mjs. From a checkout: npm run worker -- start */
import {main} from './opendia-worker-lib.mjs';

main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => { console.error(error); process.exitCode = 1; });
