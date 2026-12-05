import {
  buildShareableSubnetPlan,
  serialiseShareableSubnetPlan
} from '@/lib/shareSubnetPlan';
import type { LeafSubnet, SubnetTree } from './types';

export interface ShareLinkOptions {
  baseNetwork: number;
  basePrefix: number;
  useAzureReservations: boolean;
  leaves: LeafSubnet[];
  rowColors: Record<string, string>;
  rowComments: Record<string, string>;
  tree: SubnetTree;
}

/**
 * Generates a shareable URL for the current subnet plan.
 * This function encodes the entire state into a compact URL parameter.
 */
export function generateShareLink(options: ShareLinkOptions, baseUrl: string): string {
  const sharePlan = buildShareableSubnetPlan(options);
  const encodedState = serialiseShareableSubnetPlan(sharePlan);

  const shareUrl = new URL(baseUrl);
  shareUrl.search = ''; // Clear existing params
  shareUrl.searchParams.set('state', encodedState);

  return shareUrl.toString();
}

export { copyToClipboard } from '@/lib/clipboard';
