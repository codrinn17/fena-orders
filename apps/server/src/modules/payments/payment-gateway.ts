import type { Database } from '../../db/database.js';
import type { Currency } from '../../db/types.js';
import { getSimulationSettings } from '../simulation/simulation-settings.js';

/** Port to a payment service provider. Production would implement this with Stripe/Adyen/etc. */
export interface PaymentGateway {
  refund(input: { idempotencyKey: string; amountMinor: number; currency: Currency }): Promise<{ providerReference: string }>;
}

export class TransientProviderError extends Error {}

/** Local simulation: a short delay plus a configurable transient failure rate. */
export class SimulatedPaymentGateway implements PaymentGateway {
  constructor(private readonly db: Database, private readonly random: () => number = Math.random) {}

  async refund(input: { idempotencyKey: string }): Promise<{ providerReference: string }> {
    await new Promise((r) => setTimeout(r, 300));
    const { refundFailureRate } = await getSimulationSettings(this.db);
    if (this.random() < refundFailureRate) {
      throw new TransientProviderError('Payment provider timeout (simulated)');
    }
    // Deterministic reference: the same idempotency key always yields the same refund at the provider.
    return { providerReference: `re_sim_${input.idempotencyKey.replaceAll('-', '').slice(0, 16)}` };
  }
}
