// Client for the payment gateway. `transport` sends one request and resolves with the response body.
export class GatewayError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function createGateway(transport) {
  return {
    /**
     * Creates a charge. Rejects with a GatewayError whose code is 'timeout', 'unavailable', 'card_declined' or
     * 'invalid_request'. A request that repeats an idempotencyKey returns the first charge made with that key.
     */
    async createCharge({ customerId, cents, idempotencyKey }) {
      return transport('/charges', { customerId, cents, idempotencyKey });
    },
  };
}
