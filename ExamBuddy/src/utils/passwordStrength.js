// Password strength rules, extracted from Reg.jsx so they can be
// reused and unit-tested without rendering the registration form.
export function getPasswordInfo(password) {
  const pwd = password || '';

  const minLength = pwd.length >= 8;
  const hasUpper = /[A-Z]/.test(pwd);
  const hasLower = /[a-z]/.test(pwd);
  const hasNumber = /\d/.test(pwd);
  const hasSymbol = /[!@#$%^&*(),.?":{}|<>_\-~`[\]\\;/+=]/.test(pwd);
  const noCommon =
    !/(password|qwerty|1234|prep|prepiq|admin|user)/i.test(pwd);
  const noSpaces = !/\s/.test(pwd);

  const allOk =
    minLength && hasUpper && hasLower && hasNumber && hasSymbol && noCommon && noSpaces;

  return {
    isStrong: allOk,
    checks: { minLength, hasUpper, hasLower, hasNumber, hasSymbol, noCommon, noSpaces },
  };
}
