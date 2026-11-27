/** Per-IP limit for unauthenticated and credential-checking endpoints. */
export const AUTH_RATE_LIMIT = { max: 30, timeWindow: "1 minute" } as const;
