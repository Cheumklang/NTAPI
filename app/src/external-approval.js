'use strict';

/**
 * How the person's answer to "allow this change from another program?" is remembered.
 *
 * The dialog has three answers, in button order:
 *   0  ยกเลิก            — refuse this one
 *   1  อนุมัติ           — allow this one; ask again next time
 *   2  อนุมัติทั้งหมด     — allow every change from other programs until NTAPI closes
 *                         (or the person turns changes off in settings)
 *
 * This only decides whether the dialog is shown. Tab claims, the "ask" mode and the
 * checks on each request still apply to every call.
 */

const CHOICE = Object.freeze({ cancel: 0, once: 1, all: 2 });

function createApproval() {
  let approvedAll = false;
  return {
    /** True when the person already said "อนุมัติทั้งหมด" and the dialog can be skipped. */
    allowedWithoutAsking() {
      return approvedAll;
    },
    /** Record the dialog's answer. Returns true when this one change may go ahead. */
    answer(response) {
      if (response === CHOICE.all) approvedAll = true;
      return response === CHOICE.once || response === CHOICE.all;
    },
    /** Forget "อนุมัติทั้งหมด" (the setting was turned off, or the app is starting again). */
    reset() {
      approvedAll = false;
    },
  };
}

module.exports = { createApproval, CHOICE };
