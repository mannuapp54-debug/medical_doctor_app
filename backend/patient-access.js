function canAccessPatientRecord({ roles, permissions, isOwner, hasGrant }) {
  if (roles.includes('super_admin') || permissions.includes('patients.view_all') || isOwner) return true;
  if (roles.includes('patient') || roles.includes('doctor')) return hasGrant;
  if (permissions.includes('patients.view')) return true;
  return hasGrant;
}

function canManagePatientRecord({ roles, permissions, isOwner, hasManageGrant }) {
  if (roles.includes('super_admin') || isOwner) return true;
  if (roles.includes('patient') || roles.includes('doctor')) return hasManageGrant;
  if (permissions.includes('patients.edit')) return true;
  return hasManageGrant;
}

function isPatientOnlyAccount(roles) {
  return roles.includes('patient') && !roles.some((role) => role !== 'patient');
}

module.exports = {
  canAccessPatientRecord,
  canManagePatientRecord,
  isPatientOnlyAccount,
};
