/**
 * Internal (not exported from the package): the bearer token an ApiError's request was sent with.
 * Kept outside the error object so logging or serializing the error never reveals the token.
 */
export const requestTokens = new WeakMap<Error, string | null>();
