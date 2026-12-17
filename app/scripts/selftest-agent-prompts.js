/**
 * Two things the agent meets when it drives a tab in the person's browser:
 *
 *  1. The approval the person gives for a change from another program. The answers are
 *     ยกเลิก / อนุมัติครั้งนี้ / อนุมัติทั้งหมด. "อนุมัติทั้งหมด" skips the dialog after that
 *     until NTAPI closes; "อนุมัติครั้งนี้" and "ยกเลิก" never do.
 *  2. A plain alert() on a page the agent drives. The extension silences it (it is logged to
 *     the console instead), so the box does not stay on screen after the agent passed it.
 *
 * The silencer is read straight from app/browser-extension/background.js (between the
 * ALERT-SILENCE markers), so this test checks the shipped code. Everything runs offline.
 *
 * Run from app/:   ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron scripts/selftest-agent-prompts.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApproval, CHOICE } = require('../src/external-approval');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

// 1. Approval choices --------------------------------------------------------
check('button order: cancel 0, once 1, all 2', CHOICE.cancel === 0 && CHOICE.once === 1 && CHOICE.all === 2);

{
  const approval = createApproval();
  check('a fresh approval still asks', approval.allowedWithoutAsking() === false);
  check('cancel refuses and is not remembered', approval.answer(CHOICE.cancel) === false && approval.allowedWithoutAsking() === false);
  check('once allows this change only', approval.answer(CHOICE.once) === true && approval.allowedWithoutAsking() === false);
  check('all allows this change and is remembered', approval.answer(CHOICE.all) === true && approval.allowedWithoutAsking() === true);
  check('after all, later changes skip the dialog', approval.allowedWithoutAsking() === true);
  check('a closed dialog (no answer) refuses', createApproval().answer(undefined) === false);
  approval.reset();
  check('reset forgets "all"', approval.allowedWithoutAsking() === false);
}

// 2. Alert silencer ----------------------------------------------------------
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'browser-extension', 'background.js'), 'utf8');
  const start = src.indexOf('/* ALERT-SILENCE-START */');
  const end = src.indexOf('/* ALERT-SILENCE-END */');
  check('alert silencer block is present in background.js', start > 0 && end > start);
  if (start < 0 || end < 0) {
    console.log(`\n${failed ? `${failed} check(s) FAILED` : 'all checks passed'}`);
    process.exitCode = failed ? 1 : 0;
    return;
  }
  const block = src.slice(start, end);
  const match = block.match(/const ALERT_SILENCER = `([\s\S]*?)`;/);
  check('silencer source can be read out', Boolean(match));
  const code = match ? match[1] : '';

  const logged = [];
  const page = { console: { info: (line) => logged.push(line) } };
  page.window = page;
  vm.createContext(page);
  let ranOk = true;
  try {
    vm.runInContext(code, page);
    vm.runInContext(code, page); // a second run must not wrap it again
  } catch (err) {
    ranOk = false;
    console.error(String(err));
  }
  check('silencer runs in a page without errors', ranOk);

  let threw = null;
  try {
    vm.runInContext("window.alert('ทดสอบกล่องแจ้งเตือน'); window.__done = true;", page);
  } catch (err) {
    threw = err;
  }
  check('alert() returns at once and does not throw', threw === null && page.__done === true, threw && String(threw));
  check('alert text is logged, not shown',
    logged.length === 1 && logged[0].includes('ทดสอบกล่องแจ้งเตือน'),
    `logged: ${JSON.stringify(logged)}`);
  check('confirm() and prompt() are left alone', page.confirm === undefined && page.prompt === undefined);
}

console.log(`\n${failed ? `${failed} check(s) FAILED` : 'all checks passed'}`);
process.exitCode = failed ? 1 : 0;
