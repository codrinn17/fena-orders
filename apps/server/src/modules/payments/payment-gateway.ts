import type { Database } from '../../db/database.js';
import type { Currency } from '../../db/types.js';
import { getSimulationSettings } from '../simulation/simulation-settings.js';

export interface PaymentGateway {
  refund(input: {
    idempotencyKey: string;
    amountMinor: number;
    currency: Currency;
  }): Promise<{ providerReference: string }>;
}

export class TransientProviderError extends Error {}

export class SimulatedPaymentGateway implements PaymentGateway {
  constructor(
    private readonly db: Database,
    private readonly random: () => number = Math.random,
  ) {}

  async refund(input: { idempotencyKey: string }): Promise<{ providerReference: string }> {
    await new Promise((r) => setTimeout(r, 300));
    const { refundFailureRate } = await getSimulationSettings(this.db);
    if (this.random() < refundFailureRate) {
      throw new TransientProviderError('Payment provider timeout (simulated)');
    }
    return { providerReference: `re_sim_${input.idempotencyKey.replaceAll('-', '').slice(0, 16)}` };
  }
}
