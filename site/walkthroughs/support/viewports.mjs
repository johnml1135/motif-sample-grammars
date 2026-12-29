// The screen sizes every control must work at.
export const VIEWPORTS = [
  { name: 'wide', viewport: { width: 2560, height: 1300 } },
  { name: 'normal', viewport: { width: 1440, height: 900 } },
  { name: 'half', viewport: { width: 800, height: 900 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
];
