import { once } from 'node:events';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { constants, createGzip } from 'node:zlib';

export function acceptsBlueprintGzip(header = '') {
  return header.split(',').some(value => {
    const [encoding, ...parameters] = value.trim().toLowerCase().split(';');
    if (encoding.trim() !== 'gzip') return false;
    const quality = parameters.find(parameter => /^\s*q\s*=/.test(parameter));
    return quality === undefined || Number(quality.split('=')[1]) > 0;
  });
}

/** Host endpoint: no buffering of the complete blueprint; response drain drives Decoder iteration. */
export async function sendBlueprintStream(res, source, encode, signal, gzip = false) {
  res.setHeader('Content-Type', 'application/vnd.starmade.inspection-stream; version=1');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Accept-Encoding');
  if (gzip) {
    res.setHeader('Content-Encoding', 'gzip');
    async function* frames() {
      for await (const event of source) yield encode(event);
    }
    // Keep the first segment independently available to the browser. SMC1
    // batches would wait for up to eight frames and require a second decoder.
    await pipeline(Readable.from(frames()), createGzip({ level: 1, flush: constants.Z_SYNC_FLUSH }), res, { signal });
    return;
  }
  for await (const event of source) {
    if (res.destroyed) break;
    if (!res.write(encode(event))) await once(res, 'drain', { signal });
  }
  res.end();
}
