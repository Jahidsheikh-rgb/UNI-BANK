/** Password rule for accounts an admin creates: 10–128 characters with at least one letter and one number. */
export function validPassword(p) {
  return typeof p === 'string' && p.length >= 10 && p.length <= 128 && /[A-Za-z]/.test(p) && /\d/.test(p)
}
