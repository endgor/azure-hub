import { armList, mapLimit, resourceGraph, type AzResource } from './arm';

/** Resource types the importer reads. Everything else is ignored. */
export const IMPORT_TYPES = [
  'microsoft.network/virtualnetworks',
  'microsoft.network/networkinterfaces',
  'microsoft.network/networksecuritygroups',
  'microsoft.network/routetables',
  'microsoft.network/natgateways',
  'microsoft.network/publicipaddresses',
  'microsoft.network/azurefirewalls',
  'microsoft.network/virtualnetworkgateways',
  'microsoft.network/connections',
  'microsoft.network/localnetworkgateways',
  'microsoft.network/bastionhosts',
  'microsoft.network/privateendpoints',
  'microsoft.network/loadbalancers',
  'microsoft.network/applicationgateways',
  'microsoft.network/virtualhubs',
  'microsoft.network/virtualwans',
  'microsoft.network/vpngateways',
  'microsoft.network/vpnsites',
  'microsoft.network/expressroutegateways',
  'microsoft.network/expressroutecircuits',
  'microsoft.network/privatednszones',
  'microsoft.network/privatednszones/virtualnetworklinks',
] as const;

export const INVENTORY_QUERY = `resources
| where type in~ (${IMPORT_TYPES.map((type) => `'${type}'`).join(', ')})
| project id, name, type = tolower(type), location, subscriptionId, resourceGroup, kind, sku, properties`;

/** Child resources Resource Graph doesn't return, fetched with ARM per parent (keys are lower-case parent IDs). */
export interface Extras {
  ruleCollectionGroups: Record<string, AzResource[]>;
  dnsRecords: Record<string, AzResource[]>;
  zoneGroups: Record<string, AzResource[]>;
  hubConnections: Record<string, AzResource[]>;
  routingIntent: Record<string, AzResource[]>;
  bgpConnections: Record<string, AzResource[]>;
  hubIpConfigs: Record<string, AzResource[]>;
  /** Parents whose children could not be read (permissions, throttling). */
  failed: string[];
}

export const emptyExtras = (): Extras => ({
  ruleCollectionGroups: {},
  dnsRecords: {},
  zoneGroups: {},
  hubConnections: {},
  routingIntent: {},
  bgpConnections: {},
  hubIpConfigs: {},
  failed: [],
});

export interface Inventory {
  resources: AzResource[];
  extras: Extras;
}

export const key = (id: string | undefined) => (id ?? '').toLowerCase();

export function fetchResources(token: string, subscriptionIds: string[]): Promise<AzResource[]> {
  return resourceGraph(token, subscriptionIds, INVENTORY_QUERY);
}

export interface ExtrasRequest {
  firewallPolicyIds: string[];
  dnsZoneIds: string[];
  privateEndpointIds: string[];
  vwanHubIds: string[];
  routeServerIds: string[];
}

/** Fetches the child resources for the parents the import actually uses. */
export async function fetchExtras(token: string, wanted: ExtrasRequest, onProgress?: (done: number, total: number) => void): Promise<Extras> {
  const extras = emptyExtras();
  const jobs: { parent: string; path: string; into: Record<string, AzResource[]> }[] = [];
  const add = (ids: string[], suffix: string, into: Record<string, AzResource[]>) => {
    for (const id of ids) jobs.push({ parent: id, path: `${id}/${suffix}`, into });
  };
  add(wanted.firewallPolicyIds, 'ruleCollectionGroups?api-version=2024-05-01', extras.ruleCollectionGroups);
  add(wanted.dnsZoneIds, 'A?api-version=2024-06-01', extras.dnsRecords);
  add(wanted.privateEndpointIds, 'privateDnsZoneGroups?api-version=2024-05-01', extras.zoneGroups);
  add(wanted.vwanHubIds, 'hubVirtualNetworkConnections?api-version=2024-05-01', extras.hubConnections);
  add(wanted.vwanHubIds, 'routingIntent?api-version=2024-05-01', extras.routingIntent);
  add(wanted.routeServerIds, 'bgpConnections?api-version=2024-05-01', extras.bgpConnections);
  add(wanted.routeServerIds, 'ipConfigurations?api-version=2024-05-01', extras.hubIpConfigs);

  let done = 0;
  await mapLimit(jobs, 6, async (job) => {
    try {
      job.into[key(job.parent)] = await armList<AzResource>(token, job.path);
    } catch {
      extras.failed.push(job.parent);
    } finally {
      onProgress?.(++done, jobs.length);
    }
  });
  return extras;
}
