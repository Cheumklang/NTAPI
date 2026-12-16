'use strict';

const api = window.ntapiLock;
const main = document.getElementById('lockMain');
const quitBtn = document.getElementById('lockQuit');

const TEXT = {
  th: {
    docTitle: 'NTAPI — เข้าสู่ระบบ',
    close: 'ปิด',
    setupTitle: 'สร้างโปรไฟล์แรก',
    setupSub: 'แชท รหัสผู้ให้บริการ และข้อมูลของแอปในเครื่องนี้จะถูกย้ายเข้าโปรไฟล์นี้ เลือกใช้รหัสผ่านเพื่อกันคนอื่นเปิด หรือจะไม่ใช้รหัสผ่านก็ได้',
    loginTitle: 'เลือกโปรไฟล์เพื่อเข้าใช้งาน',
    loginSub: 'แต่ละคนมีแชท การตั้งค่า และคีย์ API แยกกัน',
    createTitle: 'เพิ่มผู้ใช้ใหม่',
    createSub: 'โปรไฟล์ใหม่เริ่มจากว่าง แชทและคีย์ API แยกจากคนอื่นทั้งหมด',
    name: 'ชื่อที่แสดง',
    namePlaceholder: 'เช่น นนท์',
    password: 'รหัสผ่าน',
    confirm: 'ยืนยันรหัสผ่าน',
    usePassword: 'ใช้รหัสผ่านสำหรับโปรไฟล์นี้',
    noPasswordHint: 'ไม่ใช้รหัสผ่าน: ใครใช้เครื่องนี้ก็เปิดโปรไฟล์นี้ได้ และคีย์ API จะถูกป้องกันด้วยระบบของเครื่องแทนรหัสผ่าน',
    noPassword: 'ไม่มีรหัสผ่าน',
    noPasswordLogin: 'โปรไฟล์นี้ไม่มีรหัสผ่าน กดปุ่มด้านล่างเพื่อเข้าใช้งาน',
    loginBtn: 'เข้าสู่ระบบ',
    enterBtn: 'เข้าใช้งาน',
    createBtn: 'สร้างโปรไฟล์และเข้าใช้งาน',
    addBtn: '+ เพิ่มผู้ใช้ใหม่',
    backBtn: 'ย้อนกลับ',
    quitBtn: 'ปิดโปรแกรม',
    hint: 'รหัสผ่านอย่างน้อย 4 ตัวอักษร · เก็บในเครื่องนี้และใช้เข้ารหัสคีย์ API ของโปรไฟล์นี้',
    forgotHint: 'หากลืมรหัสผ่านจะเข้าโปรไฟล์นี้ไม่ได้',
    opening: 'กำลังเปิดโปรไฟล์…',
    lastLogin: 'เข้าใช้ล่าสุด',
    never: 'ยังไม่เคยเข้าใช้',
    errors: {
      'invalid-password': 'รหัสผ่านไม่ถูกต้อง',
      'not-found': 'ไม่พบโปรไฟล์นี้',
      'invalid-name': 'ชื่อต้องยาว 1–32 ตัวอักษรและไม่มีอักขระควบคุม',
      'name-taken': 'มีชื่อนี้อยู่แล้ว — ใช้ชื่ออื่น',
      'weak-password': 'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร',
      'rate-limited': 'ลองผิดหลายครั้งแล้ว — รออีกสักครู่แล้วลองใหม่',
      'corrupt-registry': 'ไฟล์บัญชีผู้ใช้เสียหาย ไม่สามารถเข้าสู่ระบบได้',
      'write-failed': 'บันทึกข้อมูลไม่ได้',
      generic: 'ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง',
    },
    passMismatch: 'รหัสผ่านสองช่องไม่ตรงกัน',
  },
  en: {
    docTitle: 'NTAPI — Sign in',
    close: 'Close',
    setupTitle: 'Create your profile',
    setupSub: 'Chats, provider keys and app data on this computer move into this profile. Choose a password to keep others out, or skip the password.',
    loginTitle: 'Choose a profile',
    loginSub: 'Each person has separate chats, settings and API keys.',
    createTitle: 'Add a new user',
    createSub: 'A new profile starts empty — separate chats and API keys from everyone else.',
    name: 'Display name',
    namePlaceholder: 'e.g. Non',
    password: 'Password',
    confirm: 'Confirm password',
    usePassword: 'Use a password for this profile',
    noPasswordHint: 'No password: anyone using this computer can open this profile. Saved API keys are protected by this computer’s keychain instead.',
    noPassword: 'No password',
    noPasswordLogin: 'This profile has no password. Press the button below to open it.',
    loginBtn: 'Sign in',
    enterBtn: 'Open profile',
    createBtn: 'Create profile and sign in',
    addBtn: '+ Add a new user',
    backBtn: 'Back',
    quitBtn: 'Quit',
    hint: 'At least 4 characters · stored on this computer and used to encrypt this profile’s API keys',
    forgotHint: 'A forgotten password cannot recover this profile',
    opening: 'Opening profile…',
    lastLogin: 'Last used',
    never: 'Never used',
    errors: {
      'invalid-password': 'Wrong password',
      'not-found': 'That profile was not found',
      'invalid-name': 'Name must be 1–32 characters with no control characters',
      'name-taken': 'That name is already taken — choose another',
      'weak-password': 'Password must be at least 4 characters',
      'rate-limited': 'Too many failed attempts — wait a moment and try again',
      'corrupt-registry': 'The accounts file is damaged; sign-in is unavailable',
      'write-failed': 'Could not save the profile',
      generic: 'Something went wrong. Try again.',
    },
    passMismatch: 'The passwords do not match',
  },
};

let lang = 'th';
let state = { users: [], corrupt: false, lang: 'th' };
let mode = 'login';
let selectedId = null;
let busy = false;

function text(key) {
  return TEXT[lang][key] ?? TEXT.en[key] ?? key;
}

function errText(code) {
  return TEXT[lang].errors?.[code] || TEXT[lang].errors.generic || TEXT.en.errors.generic;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function setBusy(on) {
  busy = on;
  if (on) {
    main.replaceChildren(
      el('div', { class: 'lock-busy' }, [
        el('div', { class: 'lock-spinner', 'aria-hidden': 'true' }),
        el('div', { text: text('opening') }),
      ])
    );
  }
}

function showMessage(node, message, ok = false) {
  if (!node) return;
  node.textContent = message || '';
  node.classList.toggle('ok', Boolean(ok));
}

function formatLastLogin(value) {
  if (!value) return text('never');
  try {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return text('never');
    const day = d.toLocaleDateString(lang === 'th' ? 'th-TH' : undefined);
    return `${text('lastLogin')}: ${day}`;
  } catch {
    return text('never');
  }
}

function renderHeading(title, sub) {
  return el('div', { class: 'lock-hero' }, [el('h1', { text: title }), el('p', { text: sub })]);
}

function makeField(labelText, input) {
  return el('label', { class: 'lock-field' }, [el('span', { text: labelText }), input]);
}

function createForm({ setup }) {
  const name = el('input', {
    type: 'text',
    maxlength: '32',
    autocomplete: 'name',
    placeholder: text('namePlaceholder'),
    id: 'lockName',
  });
  const pw = el('input', {
    type: 'password',
    maxlength: '128',
    autocomplete: 'new-password',
    id: 'lockNewPassword',
  });
  const confirm = el('input', {
    type: 'password',
    maxlength: '128',
    autocomplete: 'new-password',
    id: 'lockConfirmPassword',
  });
  const pwField = makeField(text('password'), pw);
  const confirmField = makeField(text('confirm'), confirm);
  const usePassword = el('input', { type: 'checkbox', id: 'lockUsePassword', checked: true });
  const usePasswordRow = el('label', { class: 'lock-check' }, [
    usePassword,
    el('span', { text: text('usePassword') }),
  ]);
  const msg = el('p', { class: 'lock-msg', role: 'alert' });
  const hint = el('p', { class: 'lock-hint', text: text('hint') });
  const submit = el('button', { class: 'lock-btn', type: 'submit', text: text('createBtn') });
  const form = el('form', { class: 'lock-card', novalidate: true }, [
    makeField(text('name'), name),
    usePasswordRow,
    pwField,
    confirmField,
    submit,
    msg,
    hint,
    !setup
      ? el('button', {
          class: 'lock-link',
          type: 'button',
          text: text('backBtn'),
          onclick: () => {
            mode = 'login';
            render();
          },
        })
      : null,
  ]);

  const syncPasswordFields = () => {
    const on = usePassword.checked;
    pwField.hidden = !on;
    confirmField.hidden = !on;
    hint.textContent = on ? text('hint') : text('noPasswordHint');
  };
  usePassword.addEventListener('change', syncPasswordFields);
  syncPasswordFields();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    showMessage(msg, '');
    const cleanName = name.value.replace(/\s+/g, ' ').trim();
    const pass = pw.value;
    const wantsPassword = usePassword.checked;
    if (!cleanName) {
      showMessage(msg, errText('invalid-name'));
      name.focus();
      return;
    }
    if (wantsPassword && pass.length < 4) {
      showMessage(msg, errText('weak-password'));
      pw.focus();
      return;
    }
    if (wantsPassword && pass !== confirm.value) {
      showMessage(msg, text('passMismatch'));
      confirm.focus();
      return;
    }
    for (const control of form.querySelectorAll('button, input')) control.disabled = true;
    try {
      const res = await api.create(cleanName, wantsPassword ? pass : '', { passwordless: !wantsPassword });
      if (res?.ok) {
        setBusy(true);
        return;
      }
      showMessage(msg, errText(res?.error || 'generic'));
    } catch {
      showMessage(msg, errText('generic'));
    }
    for (const control of form.querySelectorAll('button, input')) control.disabled = false;
    submit.disabled = false;
  });
  setTimeout(() => name.focus(), 0);
  return form;
}

function avatarNode(user, extraClass = '') {
  const cls = `lock-avatar${extraClass ? ` ${extraClass}` : ''}`;
  if (user && user.picture) {
    return el('img', {
      class: `${cls} lock-avatar-img`,
      src: user.picture,
      alt: '',
      draggable: 'false',
    });
  }
  const initial = Array.from(String(user?.name || '').trim())[0] || '?';
  return el('span', { class: cls, 'aria-hidden': 'true', text: initial.toUpperCase() });
}

function loginForm() {
  const user = state.users.find((u) => u.id === selectedId) || state.users[0];
  if (user) selectedId = user.id;
  const needsPassword = Boolean(user && !user.passwordless);
  const pw = needsPassword
    ? el('input', {
        type: 'password',
        maxlength: '128',
        autocomplete: 'current-password',
        id: 'lockPassword',
      })
    : null;
  const msg = el('p', { class: 'lock-msg', role: 'alert' });
  const submit = el('button', {
    class: 'lock-btn',
    type: 'submit',
    text: text(needsPassword ? 'loginBtn' : 'enterBtn'),
  });
  const form = el('form', { class: 'lock-card', novalidate: true }, [
    el('div', { class: 'lock-card-user' }, [
      avatarNode(user, 'lock-avatar-lg'),
      el('h2', { class: 'lock-card-title', text: user ? user.name : '' }),
    ]),
    needsPassword
      ? makeField(text('password'), pw)
      : el('p', { class: 'lock-hint lock-passwordless-note', text: text('noPasswordLogin') }),
    submit,
    msg,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || !user) return;
    showMessage(msg, '');
    if (needsPassword && !pw.value) {
      showMessage(msg, errText('invalid-password'));
      pw.focus();
      return;
    }
    for (const control of form.querySelectorAll('button, input')) control.disabled = true;
    try {
      const res = await api.login(user.id, needsPassword ? pw.value : '');
      if (res?.ok) {
        setBusy(true);
        return;
      }
      let message = errText(res?.error || 'generic');
      if (res?.error === 'rate-limited' && res.waitMs) {
        message += ` (${Math.ceil(res.waitMs / 1000)}s)`;
      }
      showMessage(msg, message);
    } catch {
      showMessage(msg, errText('generic'));
    }
    for (const control of form.querySelectorAll('button, input')) control.disabled = false;
    submit.disabled = false;
    if (pw) pw.focus();
  });
  if (pw) setTimeout(() => pw.focus(), 0);
  else setTimeout(() => submit.focus(), 0);
  return form;
}

function userList() {
  return el(
    'div',
    { class: 'lock-users', role: 'group' },
    state.users.map((user) =>
      el(
        'button',
        {
          class: 'lock-user',
          type: 'button',
          'aria-pressed': user.id === selectedId ? 'true' : 'false',
          onclick: () => {
            selectedId = user.id;
            render();
          },
        },
        [
          avatarNode(user),
          el('span', { class: 'lock-user-name', text: user.name }),
          el('span', {
            class: 'lock-user-meta',
            text: user.passwordless ? text('noPassword') : formatLastLogin(user.lastLogin),
          }),
        ]
      )
    )
  );
}

function render() {
  if (busy) return;
  document.title = text('docTitle');
  document.documentElement.lang = lang;
  quitBtn.setAttribute('aria-label', text('close'));
  if (state.corrupt) {
    main.replaceChildren(
      renderHeading(text('loginTitle'), text('forgotHint')),
      el('div', { class: 'lock-card' }, [
        el('p', { class: 'lock-msg', text: errText('corrupt-registry') }),
      ]),
      el('button', { class: 'lock-link', type: 'button', text: text('quitBtn'), onclick: () => api.quit() })
    );
    return;
  }
  if (!state.users.length) {
    main.replaceChildren(
      renderHeading(text('setupTitle'), text('setupSub')),
      createForm({ setup: true }),
      el('p', { class: 'lock-hint', text: text('forgotHint') })
    );
    return;
  }
  if (mode === 'create') {
    main.replaceChildren(renderHeading(text('createTitle'), text('createSub')), createForm({ setup: false }));
    return;
  }
  selectedId = selectedId || state.users[0].id;
  main.replaceChildren(
    renderHeading(text('loginTitle'), text('loginSub')),
    userList(),
    loginForm(),
    el('button', {
      class: 'lock-link',
      type: 'button',
      text: text('addBtn'),
      onclick: () => {
        mode = 'create';
        render();
      },
    })
  );
}

async function init() {
  quitBtn.addEventListener('click', () => api.quit());
  try {
    state = await api.state();
    lang = state.lang === 'en' ? 'en' : 'th';
    render();
  } catch {
    lang = 'th';
    main.replaceChildren(
      renderHeading(text('loginTitle'), errText('generic')),
      el('button', { class: 'lock-link', type: 'button', text: text('quitBtn'), onclick: () => api.quit() })
    );
  }
}

init();
