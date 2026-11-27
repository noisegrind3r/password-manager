/** Internal (not exported from the package): links a ConflictError to the session that raised it. */
export const conflictTokens = new WeakMap<Error, object>();
