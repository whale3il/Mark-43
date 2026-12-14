const safeFetch: typeof globalThis.fetch = (...args) =>
  globalThis.fetch(...args);

export const fetch = safeFetch;
export const Headers = globalThis.Headers;
export const Request = globalThis.Request;
export const Response = globalThis.Response;

export default safeFetch;
