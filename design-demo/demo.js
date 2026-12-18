/* Design demo helpers only — shared confirm/prompt dialog + toast, same markup as the real app. */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(msg, cls = '') {
  const box = document.getElementById('toasts') || (() => { const d = document.createElement('div'); d.id = 'toasts'; d.className = 'toasts'; document.body.appendChild(d); return d; })();
  const el = document.createElement('div'); el.className = 'toast ' + cls; el.textContent = msg; box.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
function confirmDlg({ title = 'Are you sure?', body = '', okText = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    const el = document.createElement('div'); el.className = 'overlay';
    el.innerHTML = `<div class="modal" style="max-width:420px"><h3 style="margin-top:0">${esc(title)}</h3>${body ? `<p class="mute">${esc(body)}</p>` : ''}
      <div class="row" style="justify-content:flex-end;margin-top:18px"><button id="c-no">Cancel</button><button class="${danger ? 'danger solid' : 'primary'}" id="c-yes">${esc(okText)}</button></div></div>`;
    const done = (v) => { el.remove(); resolve(v); };
    el.querySelector('#c-no').onclick = () => done(false); el.querySelector('#c-yes').onclick = () => done(true);
    el.onclick = (e) => { if (e.target === el) done(false); };
    document.body.appendChild(el);
  });
}
function promptDlg({ title = 'Enter a value', placeholder = '', okText = 'Send', multiline = false } = {}) {
  return new Promise((resolve) => {
    const el = document.createElement('div'); el.className = 'overlay';
    el.innerHTML = `<div class="modal" style="max-width:440px"><h3 style="margin-top:0">${esc(title)}</h3>
      ${multiline ? `<textarea id="p-in" rows="3" placeholder="${esc(placeholder)}"></textarea>` : `<input id="p-in" placeholder="${esc(placeholder)}">`}
      <div class="row" style="justify-content:flex-end;margin-top:14px"><button id="p-no">Cancel</button><button class="primary" id="p-yes">${esc(okText)}</button></div></div>`;
    const input = el.querySelector('#p-in');
    const done = (v) => { el.remove(); resolve(v); };
    el.querySelector('#p-no').onclick = () => done(null); el.querySelector('#p-yes').onclick = () => done(input.value.trim() || null);
    el.onclick = (e) => { if (e.target === el) done(null); };
    document.body.appendChild(el); input.focus();
  });
}
document.querySelectorAll('[data-demo-confirm]').forEach((b) => b.onclick = () => confirmDlg(JSON.parse(b.dataset.demoConfirm)).then((v) => toast(v ? 'Confirmed' : 'Cancelled', 'info')));
document.querySelectorAll('[data-demo-prompt]').forEach((b) => b.onclick = () => promptDlg(JSON.parse(b.dataset.demoPrompt)).then((v) => toast(v ? 'Sent: ' + v : 'Cancelled', 'info')));
document.querySelectorAll('[data-demo-toast]').forEach((b) => b.onclick = () => toast(b.dataset.demoToast, b.dataset.demoToastCls || ''));
