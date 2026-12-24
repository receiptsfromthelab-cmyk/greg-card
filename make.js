// Create your own hologram: follow the prompts, the person is cut out on the phone as it records, and the four
// clips are saved on this phone only. The card page (./?mine=1) plays them the same way it plays Greg's.
import { saveCard, loadCard, shareContact } from './mycard.js';

const $ = (id) => document.getElementById(id);
const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';
const speed = Number(new URLSearchParams(location.search).get('fast')) || 1;     // for testing only
const W = 540, H = 960;                                   // one half of a cut-out video: picture | mask
const view = $('view'), vctx = view.getContext('2d'), cam = $('cam');
const out = Object.assign(document.createElement('canvas'), { width: W * 2, height: H }), octx = out.getContext('2d');
const pic = Object.assign(document.createElement('canvas'), { width: W, height: H }), pctx = pic.getContext('2d');
const small = document.createElement('canvas'), sctx = small.getContext('2d');

let segmenter, stream, mirror = false, running = false, box = null, crop = null, cancelled = false, lastStamp = 0;

async function loadTool() {
  if (segmenter) return;
  const { ImageSegmenter, FilesetResolver } = await import(CDN + '/vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks(CDN + '/wasm');
  segmenter = await ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false,
  });
}

// Where the person is in the camera picture, as used to fit them into the hologram frame.
function findPerson(data, w, h) {
  let x0 = w, x1 = 0, y0 = h, y1 = 0, n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (data[y * w + x] > 0.5) {
    n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return n > (w * h) / 400 ? { cx: (x0 + x1) / 2 / w, top: y0 / h, bottom: y1 / h } : null;
}

function frame() {
  if (!running) return;
  const vw = cam.videoWidth, vh = cam.videoHeight;
  if (vw) {
    lastStamp = Math.max(lastStamp + 1, performance.now());
    segmenter.segmentForVideo(cam, lastStamp, (res) => {
      const m = res.confidenceMasks[0], mw = m.width, mh = m.height, data = m.getAsFloat32Array();
      box = findPerson(data, mw, mh) || box;
      if (small.width !== mw || small.height !== mh) { small.width = mw; small.height = mh; }
      const img = sctx.createImageData(mw, mh);
      for (let i = 0; i < data.length; i++) { const v = data[i] > 0.5 ? 255 : 0; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
      sctx.putImageData(img, 0, 0);
      // fit: head near the top, feet at 0.85 of the frame (where the card puts the floor)
      const c = crop || { s: Math.min(W / vw, H / vh), cx: 0.5, cy: 0.5, dy: H / 2 };
      const dw = vw * c.s, dh = vh * c.s, dx = W / 2 - c.cx * dw, dy = c.dy - c.cy * dh;
      for (const [ctx, src, x0] of [[pctx, cam, 0], [octx, small, W]]) {
        ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, W, H); ctx.clip(); ctx.fillStyle = '#000'; ctx.fillRect(x0, 0, W, H);
        ctx.translate(x0, 0); if (mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); }
        ctx.drawImage(src, dx, dy, dw, dh); ctx.restore();
      }
      octx.drawImage(pic, 0, 0);
      vctx.drawImage(pic, 0, 0);
    });
  }
  requestAnimationFrame(frame);
}

function say(text, aloud = true) {
  $('say').textContent = text;
  if (aloud && window.speechSynthesis) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(text)); }
}
async function wait(seconds) {
  for (let left = seconds; left > 0; left--) {
    if (cancelled) throw new Error('cancelled');
    $('count').textContent = left; await new Promise((r) => setTimeout(r, 1000 / speed));
  }
  $('count').textContent = '';
}

// Records one clip while running its prompts.
async function record(audio, script) {
  const tracks = [...out.captureStream(30).getVideoTracks(), ...(audio ? stream.getAudioTracks() : [])];
  const type = ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: type, videoBitsPerSecond: 3_000_000 });
  const parts = []; rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const ended = new Promise((r) => { rec.onstop = r; });
  const t0 = performance.now(); rec.start();
  try { await script(); } finally { rec.stop(); await ended; }
  return { blob: new Blob(parts, { type: type.split(';')[0] }), seconds: (performance.now() - t0) / 1000 };
}

function stopAll() {
  running = false; stream?.getTracks().forEach((t) => t.stop()); stream = null; cam.srcObject = null;
  window.speechSynthesis?.cancel(); $('stage').hidden = true;
}

async function make(facing) {
  const info = { name: $('name').value.trim(), tel: $('tel').value.trim(), email: $('email').value.trim() };
  if (!info.name) { $('problem').textContent = 'Please type your name first.'; return; }
  $('problem').textContent = 'Getting ready...'; cancelled = false; box = crop = null; mirror = facing === 'user';
  if (window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance('Getting ready.'));   // iPhone: speech must start from a tap
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true });
    cam.srcObject = stream; await cam.play(); await loadTool();
    $('stage').hidden = false; running = true; frame();
    say('Step back until I can see all of you. Yes, the feet too. Arms at your sides.'); await wait(8);
    if (!box) throw new Error('I could not see you. Try better light and stand further back.');
    const s = (0.75 * H) / ((box.bottom - box.top) * cam.videoHeight);
    crop = { s, cx: box.cx, cy: box.bottom, dy: 0.85 * H };
    const still = document.createElement('canvas'); still.width = 270; still.height = 480;
    await wait(1); still.getContext('2d').drawImage(pic, 0, 0, 270, 480);
    const clips = {};
    say('Hold still. I said take a picture, not lollygag around.'); clips.idle = await record(false, () => wait(3));
    clips.wave = await record(false, async () => { say('Now wave. Big. Like your ride is leaving without you.'); await wait(4); say('Stop. They left anyway.'); await wait(2); });
    say('No ride. Arms down. We will get through this.'); await wait(3);
    clips.cross = await record(false, async () => { say('Cross your arms. Look like you just found out who took the ride.'); await wait(5); say('Arms down. It was your own hologram.'); await wait(3); });
    say('Last one. Ten seconds. Say the thing you want people to remember about you.'); await wait(5);
    clips.talking = await record(true, async () => { say('Talk now.', false); await wait(10); });
    say('Got it. That was beautiful. Building your character. Bad news: it is better at this than you. Good news: it is taking you with it.'); stopAll();
    await saveCard({ info, clips, photo: still.toDataURL('image/jpeg', 0.8) });
    if (!localStorage.getItem('uai-name')) localStorage.setItem('uai-name', info.name.split(' ')[0].slice(0, 24));   // fills the room's name box
    showDone();
  } catch (e) {
    stopAll();
    $('problem').textContent = e.message === 'cancelled' ? '' : (e.name === 'NotAllowedError' ? 'I need the camera and microphone for this. Allow them, then try again.' : 'That did not work: ' + e.message);
    return;
  }
  $('problem').textContent = '';
}

// The room's address is only known on the private preview, or on a phone that was sent the invite link.
const room = location.pathname.startsWith('/card/') ? location.origin + '/' : localStorage.getItem('uai-room');
if (room) { $('drop').href = room; $('drop').hidden = false; }
let mine = null;
async function showDone() { mine = await loadCard(); $('form').hidden = !!mine; $('done').hidden = !mine; }
$('front').addEventListener('click', () => make('user'));
$('back').addEventListener('click', () => make('environment'));
$('stop').addEventListener('click', () => { cancelled = true; });
$('share').addEventListener('click', () => shareContact(mine));
$('redo').addEventListener('click', () => { $('done').hidden = true; $('form').hidden = false; $('name').value = mine.info.name; $('tel').value = mine.info.tel; $('email').value = mine.info.email; });
showDone();
