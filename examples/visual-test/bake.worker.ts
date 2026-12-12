import { bakeTransfers, executeBakeJob, type BakeJob } from '../../src/viewer/bakeCache.js';

self.onmessage = (event: MessageEvent<BakeJob>) => {
  void executeBakeJob(event.data).then(result => self.postMessage(result, { transfer: bakeTransfers(result) }))
    .catch(error => setTimeout(() => { throw error; }));
};
