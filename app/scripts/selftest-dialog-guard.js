/**
 * Extension dialog guard: a click that opens an alert must not hang.
 *
 * The guard code is read straight from app/browser-extension/background.js (the block
 * between the DIALOG-WATCH markers), so this test checks the shipped code, not a copy.
 * Everything runs offline; there is no Chrome here.
 *
 * Run from app/:   node scripts/selftest-dialog-guard.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'browser-extension', 'background.js'), 'utf8');
  const start = src.indexOf('/* DIALOG-WATCH-START */');
  const end = src.indexOf('/* DIALOG-WATCH-END */');
  check('guard block is present in background.js', start > 0 && end > start);
  if (start < 0 || end < 0) return;
  const { untilDialog, noteDialogOpened, dialogWaiters } = new Function(
    `${src.slice(start, end)}\nreturn { untilDialog, noteDialogOpened, dialogWaiters };`
  )();

  // 1. A command that finishes normally hands back its value and no dialog.
  const plain = await untilDialog(1, async () => 'done');
  check('a normal command returns its value', plain.value === 'done' && plain.dialog === undefined);

  // 2. A command that fails fails the same way for the caller.
  let thrown = null;
  try {
    await untilDialog(1, async () => {
      throw new Error('boom');
    });
  } catch (err) {
    thrown = err;
  }
  check('a failing command rejects for the caller', Boolean(thrown) && thrown.message === 'boom');

  // 3. A dialog that opens while the command waits stops the wait at once.
  let answer = null;
  const frozen = untilDialog(2, () => new Promise((resolve) => { answer = resolve; }));
  await tick();
  noteDialogOpened(2, { type: 'alert', message: 'hi' });
  const won = await Promise.race([frozen, tick(500).then(() => 'timed out')]);
  check('a dialog stops the wait without waiting for the command',
    won !== 'timed out' && won.dialog && won.dialog.type === 'alert',
    typeof won === 'string' ? won : JSON.stringify(won && won.dialog));

  // 4. The frozen command is still pending until the dialog is answered, then it settles.
  const stillFrozen = await Promise.race([won.settled.then(() => 'settled early'), tick(20).then(() => 'still frozen')]);
  check('the frozen command stays pending until answered', stillFrozen === 'still frozen', stillFrozen);
  answer('answered');
  check('settled resolves after the dialog is answered', (await won.settled) === 'answered');

  // 5. Nothing is left waiting on the tab afterwards.
  check('no waiter is left on the tab', !dialogWaiters.has(2));

  // 6. A dialog on another tab does not wake this one.
  let answerOther = null;
  const other = untilDialog(3, () => new Promise((resolve) => { answerOther = resolve; }));
  await tick();
  noteDialogOpened(4, { type: 'alert' });
  const notWoken = await Promise.race([other.then(() => 'woke'), tick(30).then(() => 'still waiting')]);
  check('a dialog on another tab does not wake it', notWoken === 'still waiting', notWoken);
  answerOther('finished');
  await other;

  // 7. A dialog after the command has finished changes nothing.
  const quick = await untilDialog(5, async () => 'fast');
  noteDialogOpened(5, { type: 'alert' });
  check('a late dialog does not touch a finished command', quick.value === 'fast' && quick.dialog === undefined);

  // 8. Two commands on the same tab are both woken by one dialog.
  const first = untilDialog(6, () => new Promise(() => {}));
  const second = untilDialog(6, () => new Promise(() => {}));
  await tick();
  noteDialogOpened(6, { type: 'confirm' });
  const [a, b] = await Promise.all([first, second]);
  check('one dialog wakes every waiting command on that tab', Boolean(a.dialog) && Boolean(b.dialog));
}

main()
  .then(() => {
    if (failed) {
      console.error(`${failed} check(s) failed`);
      process.exit(1);
    }
    console.log('all dialog guard checks passed');
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
