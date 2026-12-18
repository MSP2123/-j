// Demo helpers only: M3 confirm / prompt dialogs and snackbars for 06-dialogs.html
const layer = document.getElementById('layer'), snack = document.getElementById('snack');
let timer;
function say(msg, bad) { snack.textContent = msg; snack.style.background = bad ? '#BA1A1A' : '#313036'; snack.style.display = 'block'; clearTimeout(timer); timer = setTimeout(() => snack.style.display = 'none', 4000); }
const box = 'background:#ECE7F2;border-radius:28px;padding:24px;box-sizing:border-box;box-shadow:0 8px 24px #0003;width:100%;';
function close(msg) { layer.style.display = 'none'; layer.innerHTML = ''; say(msg); }
function confirmDlg(title, body, ok) {
  layer.innerHTML = `<div role="dialog" aria-label="Confirm" style="${box}max-width:312px"><h2 style="font-size:24px;line-height:32px;font-weight:400">${title}</h2><p style="font-size:14px;line-height:20px;color:#46464F;margin-top:16px">${body}</p><div style="display:flex;justify-content:flex-end;gap:8px;margin-top:24px"><button class="b" id="no">Cancel</button><button class="b" style="color:#BA1A1A" id="yes">${ok}</button></div></div>`;
  layer.style.display = 'flex';
  document.getElementById('no').onclick = () => close('Cancelled'); document.getElementById('yes').onclick = () => close('Confirmed');
}
function promptDlg() {
  layer.innerHTML = `<div role="dialog" aria-label="Message the class" style="${box}max-width:440px"><h2 style="font-size:24px;line-height:32px;font-weight:400;margin-bottom:20px">Message the whole class</h2><label class="fl" style="--c:#ECE7F2"><span>Message</span><textarea rows="3" placeholder="e.g. 5 minutes left!"></textarea></label><div style="display:flex;justify-content:flex-end;gap:8px;margin-top:24px"><button class="b" id="no">Cancel</button><button class="b f" id="yes">Send</button></div></div>`;
  layer.style.display = 'flex';
  document.getElementById('no').onclick = () => close('Cancelled'); document.getElementById('yes').onclick = () => close('Message sent to class');
}
const acts = { openDel: () => confirmDlg('Delete this test?', 'Past session results are kept.', 'Delete'), openEnd: () => confirmDlg('End the test now?', 'All in-progress attempts will be submitted and graded.', 'End test'), openMsg: promptDlg, info: () => say('Bob joined'), alertT: () => say('Bob tried to PASTE (strike 1)', true) };
document.querySelectorAll('[data-act]').forEach((b) => b.onclick = acts[b.dataset.act]);
