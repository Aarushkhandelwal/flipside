// Runs the sound maths off the page, so music and scrolling stay smooth.
import { measure } from './sound.js';

onmessage = ({ data: { id, samples } }) => {
  let result = null;
  try { result = measure(samples); } catch (err) { console.warn(err); }
  postMessage({ id, result });
};
