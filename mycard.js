// A person's own card: saved in this phone's browser only, shared only when they tap the button.
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('uai-mycard', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('card');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(mode, work) {
  const db = await open();
  return new Promise((ok, no) => {
    const tx = db.transaction('card', mode), req = work(tx.objectStore('card'));
    tx.oncomplete = () => { db.close(); ok(req.result); }; tx.onerror = () => { db.close(); no(tx.error); };
  });
}
export const saveCard = (card) => run('readwrite', (s) => s.put(card, 'mine'));
export const loadCard = () => run('readonly', (s) => s.get('mine')).catch(() => null);

export const saveNote = (note) => run('readwrite', (s) => s.put(note, 'note'));
export const loadNote = () => run('readonly', (s) => s.get('note')).catch(() => null);

export function vcard({ info, photo }) {
  const esc = (t) => String(t).replace(/[\\;,]/g, '\\$&').replace(/[\r\n]+/g, ' ');
  const [first, ...rest] = info.name.split(/\s+/);
  return ['BEGIN:VCARD', 'VERSION:3.0', `N:${esc(rest.join(' '))};${esc(first)};;;`, `FN:${esc(info.name)}`,
    info.tel && `TEL;TYPE=CELL:${esc(info.tel)}`, info.email && `EMAIL;TYPE=INTERNET:${esc(info.email)}`,
    photo && `PHOTO;ENCODING=b;TYPE=JPEG:${photo.split(',')[1]}`, 'END:VCARD'].filter(Boolean).join('\r\n') + '\r\n';
}

// Opens the phone's share sheet (AirDrop on iPhone); downloads the contact file where sharing is not offered.
export async function shareContact(card) {
  const file = new File([vcard(card)], card.info.name.replace(/[^\w -]/g, '').trim().replace(/ +/g, '-') + '.vcf', { type: 'text/vcard' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const url = URL.createObjectURL(file), a = Object.assign(document.createElement('a'), { href: url, download: file.name });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
