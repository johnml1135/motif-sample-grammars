// A pack this large takes a long download and several hundred megabytes of memory once open,
// so a visitor is asked before it is loaded. The packs of most grammars are about 2 MiB.
export const ASK_ABOVE_BYTES = 8 * 1024 * 1024;

/** The size to tell the visitor, such as "16 MB", or '' when the pack may load without asking. */
export function sizeToConfirm(packBytes) {
  return packBytes > ASK_ABOVE_BYTES ? `${Math.round(packBytes / (1024 * 1024))} MB` : '';
}
