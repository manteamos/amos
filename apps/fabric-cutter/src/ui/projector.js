// The projector window. It only draws what the main window sends and reports pointer input.
import { apply } from '../core/homography.js';
import { THEMES, cross, drawScene } from './draw.js';

const c = document.getElementById('c'), ctx = c.getContext('2d'), ch = new BroadcastChannel('fabric-cutter');
let msg = null;

function paint() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, c.height);
  if (!msg) return;
  if (msg.mode === 'cal') {
    for (const m of msg.marks) {
      const p = [m.screen[0] * c.width, m.screen[1] * c.height];
      cross(ctx, p, m.active ? 45 : 18, m.active ? '#fff' : '#3a7', m.active ? 2 : 1);
      if (m.active) { ctx.fillStyle = '#fff'; ctx.font = '28px system-ui'; ctx.fillText(m.label, p[0] + 14, p[1] - 14); }
    }
  } else if (msg.mode === 'scene' && msg.H) {
    // H maps the bed to window fractions, so it survives a change of pixel density.
    drawScene(ctx, (p) => { const q = apply(msg.H, p); return [q[0] * c.width, q[1] * c.height]; }, msg.scene, THEMES.projector);
  }
}
function size() {
  c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
  ch.postMessage({ from: 'projector', type: 'hello', w: c.width, h: c.height });
  paint();
}
ch.onmessage = ({ data }) => {
  if (data.from !== 'main') return;
  if (data.type === 'who') ch.postMessage({ from: 'projector', type: 'hello', w: c.width, h: c.height });
  else { msg = data; paint(); }
};
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'dblclick']) c.addEventListener(type, (e) => {
  if (type === 'pointermove' && !e.buttons) return;
  ch.postMessage({ from: 'projector', type: 'pointer', kind: type, at: [e.clientX / innerWidth, e.clientY / innerHeight] });
});
addEventListener('keydown', (e) => {
  if (e.key.startsWith('Arrow') || e.key === 'Enter') { e.preventDefault(); ch.postMessage({ from: 'projector', type: 'key', key: e.key, shift: e.shiftKey }); }
});
c.addEventListener('click', () => {
  document.getElementById('tip').hidden = true;
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
});
addEventListener('pagehide', () => ch.postMessage({ from: 'projector', type: 'bye' }));
addEventListener('resize', size);
size();
