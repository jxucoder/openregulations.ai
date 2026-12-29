import test from 'node:test';
import assert from 'node:assert/strict';
import { batchStream } from './batches.js';

test('a failed batch retries the same cursor, suppresses overlaps and coalesces reads', async () => {
  const calls = [],
    items = [];
  const stream = batchStream(
    { next: 'g25', total: 3, rows: [{ id: 'a' }] },
    async (cursor) => {
      calls.push(cursor);
      if (calls.length === 1) throw Error('offline');
      return { next: null, rows: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    },
    (rows) => items.push(...rows),
  );
  await assert.rejects(stream.next());
  await Promise.all([stream.next(), stream.next()]);
  assert.deepEqual(calls, ['g25', 'g25']);
  assert.deepEqual(
    items.map((x) => x.id),
    ['b', 'c'],
  );
  assert.equal(stream.count, 3);
  assert.ok(stream.done);
});
