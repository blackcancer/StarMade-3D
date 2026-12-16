/** Keep v1 frames little-endian even on big-endian hosts. */
const nativeLittleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export function writeFrameWords(bytes: Uint8Array, offset: number, words: Uint32Array, little = nativeLittleEndian) {
  if (little) bytes.set(new Uint8Array(words.buffer, words.byteOffset, words.byteLength), offset);
  else {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset);
    for (let i = 0; i < words.length; i++) view.setUint32(i * 4, words[i], true);
  }
}

/** Input is owned by the frame reader and aligned. No network storage is borrowed. */
export function takeFrameWords(bytes: Uint8Array, little = nativeLittleEndian) {
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  if (!little) {
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    for (let i = 0; i < words.length; i++) words[i] = view.getUint32(i * 4, true);
  }
  return words;
}
