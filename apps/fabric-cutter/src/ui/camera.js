// Camera dialog: mark the bed corners, photograph it empty, then find the cloth.
import { fitHomography } from '../core/homography.js';
import { detectFabric, rectify } from '../core/vision.js';
import { dot } from './draw.js';

const CELL = 5;
const NAMES = ['front left (machine zero)', 'front right', 'back right', 'back left'];

export function cameraDialog({ getBed, load, store, blankProjector, onFound }) {
  const $ = (id) => document.getElementById(id);
  const dlg = $('cam'), view = $('camview'), ctx = view.getContext('2d', { willReadFrequently: true }), help = $('camhelp');
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true;
  let stream = null, marking = null, empty = null, raf = 0;
  const buttons = () => { $('camempty').disabled = !load(); $('camfind').disabled = !load() || !empty; };
  const valid = () => { const c = load(); return c && c.w === view.width && c.h === view.height ? c : null; };

  function loop() {
    ctx.drawImage(video, 0, 0);
    for (const p of marking ?? valid()?.pts ?? []) dot(ctx, p, view.width / 160, '#ffe000');
    raf = requestAnimationFrame(loop);
  }
  async function still() {
    blankProjector(true); // projected light would be mistaken for cloth
    try {
      await new Promise((r) => setTimeout(r, 700));
      ctx.drawImage(video, 0, 0);
      const c = valid();
      if (!c) throw new Error('The camera picture changed size. Mark the bed corners again.');
      const bed = getBed(), H = fitHomography([[0, 0], [bed.w, 0], [bed.w, bed.h], [0, bed.h]], c.pts);
      return rectify(ctx.getImageData(0, 0, view.width, view.height), H, bed, CELL);
    } finally { blankProjector(false); }
  }
  const attempt = async (f) => { try { await f(); } catch (e) { help.textContent = e.message; } buttons(); };

  view.onclick = (e) => {
    if (!marking) return;
    const r = view.getBoundingClientRect();
    marking.push([((e.clientX - r.left) / r.width) * view.width, ((e.clientY - r.top) / r.height) * view.height]);
    if (marking.length < 4) { help.textContent = `Click the ${NAMES[marking.length]} corner of the bed.`; return; }
    store({ pts: marking, w: view.width, h: view.height });
    marking = null; empty = null;
    help.textContent = 'Corners saved. Clear the bed, then take the empty picture.';
    buttons();
  };
  $('cammark').onclick = () => { marking = []; help.textContent = `Click the ${NAMES[0]} corner of the bed.`; };
  $('camempty').onclick = () => attempt(async () => { empty = await still(); help.textContent = 'Got it. Lay the fabric flat, then choose Find fabric.'; });
  $('camfind').onclick = () => attempt(async () => {
    const shot = await still();
    if (shot.w !== empty.w || shot.h !== empty.h) throw new Error('The bed size changed. Take the empty picture again.');
    const outline = detectFabric(empty, shot);
    if (!outline) { help.textContent = 'No fabric stood out from the empty bed. Check the lighting, or trace the edge by hand.'; return; }
    onFound(outline);
    dlg.close();
  });
  $('camclose').onclick = () => dlg.close();
  dlg.addEventListener('close', () => { cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); stream = null; marking = null; });

  return async () => {
    dlg.showModal();
    buttons();
    $('cammark').disabled = true;
    help.textContent = 'Starting the camera…';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } } });
      video.srcObject = stream;
      await video.play();
      view.width = video.videoWidth; view.height = video.videoHeight;
      $('cammark').disabled = false;
      help.textContent = valid() ? (empty ? 'Lay the fabric flat, then choose Find fabric.' : 'Clear the bed, then take the empty picture.') : 'Start by marking the four corners of the bed.';
      loop();
    } catch { help.textContent = 'No camera is available. Check it is plugged in and allowed in the browser.'; }
  };
}
