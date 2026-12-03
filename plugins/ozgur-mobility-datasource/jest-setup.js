// Jest setup provided by Grafana scaffolding
import './.config/jest-setup';
import { clearImmediate as nodeClearImmediate, setImmediate as nodeSetImmediate } from 'timers';

// React 19's scheduler picks its task loop at import time: setImmediate when available (Node),
// otherwise MessageChannel. jsdom hides setImmediate, so the scheduler used the worker_threads
// MessageChannel that .config/jest-setup.js installs; its port stays referenced forever and keeps
// the Jest process alive after the last test (in-band runs never exit). Exposing Node's own
// setImmediate restores the scheduler's Node code path, which does not hold the event loop open.
if (typeof globalThis.setImmediate === 'undefined') {
  Object.assign(globalThis, { setImmediate: nodeSetImmediate, clearImmediate: nodeClearImmediate });
}
