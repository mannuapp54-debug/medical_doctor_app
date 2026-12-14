function isValidAdminPassword(password) {
  if (
    typeof password !== 'string' ||
    password.length < 14 ||
    Buffer.byteLength(password, 'utf8') > 72
  ) {
    return false;
  }

  const characterGroups = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;

  return characterGroups >= 3;
}

module.exports = { isValidAdminPassword };
