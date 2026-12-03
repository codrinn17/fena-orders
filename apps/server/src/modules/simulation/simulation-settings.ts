import { z } from 'zod';
import type { Executor } from '../../db/database.js';

/**
 * Failure rates for the simulated third parties. Stored in the database (not env vars) so they can be
 * changed at runtime from the UI and are seen by every API/worker instance — this is how the retry
 * behaviour is demonstrated without a real email provider.
 */
export const simulationSettingsSchema = z.object({
  emailFailureRate: z.number().min(0).max(1),
  refundFailureRate: z.number().min(0).max(1),
});
export type SimulationSettings = z.infer<typeof simulationSettingsSchema>;

const DEFAULTS: SimulationSettings = { emailFailureRate: 0, refundFailureRate: 0 };
const KEY = 'third_party_failures';

export async function getSimulationSettings(exec: Executor): Promise<SimulationSettings> {
  const row = await exec.selectFrom('simulation_settings').select('value').where('key', '=', KEY).executeTakeFirst();
  const parsed = simulationSettingsSchema.partial().safeParse(row?.value ?? {});
  return { ...DEFAULTS, ...(parsed.success ? parsed.data : {}) };
}

export async function updateSimulationSettings(exec: Executor, patch: Partial<SimulationSettings>): Promise<SimulationSettings> {
  const next = simulationSettingsSchema.parse({ ...(await getSimulationSettings(exec)), ...patch });
  await exec
    .insertInto('simulation_settings')
    .values({ key: KEY, value: JSON.stringify(next) })
    .onConflict((oc) => oc.column('key').doUpdateSet({ value: JSON.stringify(next) }))
    .execute();
  return next;
}
