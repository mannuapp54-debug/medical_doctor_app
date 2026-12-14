const assert = require('node:assert/strict');
const test = require('node:test');
const { canTransitionQueueStatus, nextQueueSequence } = require('./queue-domain');

test('queue transitions follow waiting, called, in-consultation, and terminal states', () => {
  assert.equal(canTransitionQueueStatus('waiting', 'called'), true);
  assert.equal(canTransitionQueueStatus('called', 'waiting'), true);
  assert.equal(canTransitionQueueStatus('called', 'with_doctor'), true);
  assert.equal(canTransitionQueueStatus('with_doctor', 'completed'), true);
  assert.equal(canTransitionQueueStatus('waiting', 'completed'), false);
  assert.equal(canTransitionQueueStatus('completed', 'waiting'), false);
  assert.equal(canTransitionQueueStatus('no_show', 'called'), false);
});

test('queue sequence numbers increment only within the MySQL unsigned integer range', () => {
  assert.equal(nextQueueSequence(0), 1);
  assert.equal(nextQueueSequence(38), 39);
  assert.throws(() => nextQueueSequence(-1), RangeError);
  assert.throws(() => nextQueueSequence(4294967295), RangeError);
});
