const allowedQueueTransitions = {
  waiting: ['called', 'cancelled', 'no_show'],
  called: ['waiting', 'with_doctor', 'cancelled', 'no_show'],
  with_doctor: ['completed'],
  completed: [],
  cancelled: [],
  no_show: [],
};

function canTransitionQueueStatus(fromStatus, toStatus) {
  return Boolean(allowedQueueTransitions[fromStatus]?.includes(toStatus));
}

function nextQueueSequence(lastSequence) {
  const sequence = Number(lastSequence);
  if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence >= 4294967295) {
    throw new RangeError('Queue sequence is outside the supported range.');
  }
  return sequence + 1;
}

module.exports = { canTransitionQueueStatus, nextQueueSequence };
