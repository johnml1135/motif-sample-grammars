// A page for the tests of the modules that need one.
import { JSDOM } from 'jsdom';

export function makePage(body = '', options = {}) {
  const { window } = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { pretendToBeVisual: true, ...options });
  for (const name of ['window', 'Window', 'document', 'navigator', 'Node', 'Element', 'HTMLElement', 'DOMParser', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'DOMRect', 'location', 'history', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'DocumentFragment', 'Text', 'Range', 'ShadowRoot', 'SVGElement', 'HTMLAnchorElement', 'HTMLInputElement', 'HTMLTextAreaElement']) {
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true });
  }
  // jsdom lays nothing out, and scrolls nothing.
  window.Element.prototype.scrollIntoView = () => {};
  const rect = () => new window.DOMRect(10, 10, 40, 16);
  window.DOMRect ||= class {
    constructor(x = 0, y = 0, width = 0, height = 0) {
      Object.assign(this, { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height });
    }
  };
  globalThis.DOMRect = window.DOMRect;
  for (const proto of [window.Element.prototype, window.Range.prototype]) {
    proto.getBoundingClientRect = rect;
    proto.getClientRects = () => [rect()];
  }
  return window;
}
