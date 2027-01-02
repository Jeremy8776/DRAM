/** Names that people give to keys and passwords. */
const SECRET_NAME = /key|token|secret|passw|credential|auth|cookie/i;

/** A guess from the name alone, for a variable or a header. */
export const looksSecret = (name: string): boolean => SECRET_NAME.test(name);
