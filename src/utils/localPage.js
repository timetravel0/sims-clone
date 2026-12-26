/**
 * True when the page runs on the developer's own machine, where `npm run app`
 * may have started a companion server. A published page must never contact ports
 * on its visitor's computer.
 */
export function isLocalPage(host = globalThis.location?.hostname) {
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}
