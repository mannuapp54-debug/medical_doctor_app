function getStatusAfterMarkingVisited(status) {
  if (status === 'confirmed' || status === 'visited') return 'visited';
  return null;
}

function canCancelAppointment(status) {
  return status === 'confirmed' || status === 'cancelled';
}

module.exports = { canCancelAppointment, getStatusAfterMarkingVisited };
