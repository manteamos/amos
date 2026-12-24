import { nest } from '../core/nest.js';
onmessage = ({ data }) => {
  try { postMessage({ done: nest(data, (progress, tries) => postMessage({ progress, tries })) }); }
  catch (e) { postMessage({ error: e.message }); }
};
