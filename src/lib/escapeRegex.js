/** Escape user input before using it in a RegExp — makes search a literal match (no ReDoS / injection). */
export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
