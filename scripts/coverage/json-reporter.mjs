import { writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { spec } from 'node:test/reporters';

// Share the spec pipeline so Node only attaches two reporters to TestsStream.
async function* captureSummary(events) {
  for await (const event of events) {
    if (event.type === 'test:coverage') {
      writeFileSync('coverage/native-summary.json', JSON.stringify(event.data.summary, null, 2) + '\n');
    }
    yield event;
  }
}

export default async function* report(events) {
  const input = Readable.from(captureSummary(events));
  const output = new spec();
  input.on("error", error => output.destroy(error));
  yield* input.pipe(output);
}
