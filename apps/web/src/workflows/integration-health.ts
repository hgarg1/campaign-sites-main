/**
 * PW-402: checks one integration's credentials after a save
 * (lib/integration-health.ts). The hourly hygiene sweep checks any the start
 * never reached.
 */
import { integrationHealthStep } from './integration-health-steps';

export interface IntegrationHealthInput {
  kind: 'website' | 'organization';
  id: string;
}

export async function integrationHealthRun(input: IntegrationHealthInput): Promise<Record<string, unknown>> {
  'use workflow';
  return integrationHealthStep(input);
}
