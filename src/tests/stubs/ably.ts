// Test stand-in for the "ably" package (not installed in the offline sandbox). The service tests never open a connection.
export class Realtime { constructor(..._args: unknown[]) {} }
export class Rest { constructor(..._args: unknown[]) {} }
export default { Realtime, Rest };
