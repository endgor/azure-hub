import { formatIp } from './ip';
import type { TDnsZone, TEndpoint, Topology } from './topology';
import type { Hop } from './trace';

export interface DnsAnswer {
  ip?: number;
  hops: Hop[];
  error?: { title: string; detail?: string };
}

const normalise = (name: string) => name.trim().toLowerCase().replace(/\.$/, '');

/** Records a zone holds: manual ones, autoregistered VMs, and private endpoints via zone groups. */
export function zoneRecords(topo: Topology, zone: TDnsZone): { name: string; ip: number | null; origin: string }[] {
  const records = zone.records.map((record) => ({ ...record, origin: 'record' }));
  for (const link of zone.links) {
    if (!link.autoRegistration) continue;
    for (const endpoint of topo.endpoints.values()) {
      if (endpoint.kind === 'vm' && endpoint.vnetId === link.vnetId) {
        records.push({ name: endpoint.name.toLowerCase(), ip: endpoint.ip, origin: `autoregistered from ${topo.vnets.get(link.vnetId)?.name}` });
      }
    }
  }
  for (const id of zone.endpointIds) {
    const endpoint = topo.endpoints.get(id);
    const label = endpoint?.fqdn?.split('.')[0];
    if (endpoint && label) records.push({ name: label, ip: endpoint.ip, origin: `zone group of ${endpoint.name}` });
  }
  return records;
}

/** Names worth suggesting in the trace panel. */
export function knownNames(topo: Topology): string[] {
  const names = new Set<string>();
  for (const endpoint of topo.endpoints.values()) if (endpoint.fqdn) names.add(endpoint.fqdn);
  for (const zone of topo.dnsZones.values()) {
    if (zone.zoneName.startsWith('privatelink.')) continue;
    for (const record of zoneRecords(topo, zone)) names.add(`${record.name}.${zone.zoneName}`);
  }
  return [...names].sort();
}

/**
 * Resolves a name the way Azure-provided DNS (168.63.129.16) does for a client in a VNet:
 * private DNS zones linked to that VNet first, then public DNS. Private endpoint names are a
 * public CNAME to `<name>.privatelink.<suffix>`, which only a linked privatelink zone answers privately.
 */
export function resolveName(topo: Topology, source: TEndpoint, rawName: string): DnsAnswer {
  const name = normalise(rawName);
  const hops: Hop[] = [];
  if (!name) return { hops, error: { title: 'Enter a name to resolve' } };

  const endpoint = [...topo.endpoints.values()].find((e) => e.fqdn === name);
  let query = name;
  if (endpoint && !name.includes('.privatelink.')) {
    const [label, ...rest] = name.split('.');
    query = `${label}.privatelink.${rest.join('.')}`;
    hops.push({ nodeId: source.id, status: 'info', title: `Public DNS: ${name} is a CNAME to ${query}`, detail: 'Azure adds this CNAME for services with a private endpoint.' });
  }
  const publicEndpointError = () => ({
    title: `${name} resolves to the service's public IP`,
    detail: 'Traffic would go to the public endpoint, not the private endpoint. Link the privatelink zone to this VNet (links don’t carry over peerings).',
  });

  if (source.kind === 'onPremises') {
    return {
      hops,
      error: {
        title: 'On-premises can’t resolve Azure private DNS zones directly',
        detail: 'On-premises DNS needs a conditional forwarder to a DNS Private Resolver inbound endpoint (or a DNS server VM) in a VNet linked to the zone. That isn’t simulated.',
      },
    };
  }
  if (source.kind === 'internet' || !source.vnetId) {
    return { hops, error: endpoint ? publicEndpointError() : { title: `${name} isn't resolvable from the internet`, detail: 'Private DNS zones only answer clients in linked VNets.' } };
  }

  const vnet = topo.vnets.get(source.vnetId);
  const linked = (vnet?.dnsLinks ?? []).map((link) => topo.dnsZones.get(link.zoneId)).filter((zone): zone is TDnsZone => Boolean(zone));
  const zone = linked
    .filter((z) => query === z.zoneName || query.endsWith(`.${z.zoneName}`))
    .sort((a, b) => b.zoneName.length - a.zoneName.length)[0];

  if (!zone) {
    const elsewhere = [...topo.dnsZones.values()].find((z) => query.endsWith(`.${z.zoneName}`));
    const where = elsewhere
      ? `${elsewhere.zoneName} exists but is linked to ${elsewhere.links.map((l) => topo.vnets.get(l.vnetId)?.name).join(', ') || 'no VNet'}, not ${vnet?.name}.`
      : `No private zone linked to ${vnet?.name} covers this name.`;
    if (endpoint) {
      const error = publicEndpointError();
      return { hops, error: { ...error, detail: `${where} ${error.detail}` } };
    }
    return { hops, error: { title: `NXDOMAIN: ${name}`, detail: where } };
  }

  const label = query === zone.zoneName ? '@' : query.slice(0, -(zone.zoneName.length + 1));
  const record = zoneRecords(topo, zone).find((r) => r.name === label && r.ip !== null);
  if (!record) {
    if (zone.fallbackToInternet && endpoint) {
      hops.push({ nodeId: zone.id, status: 'warn', title: `${zone.zoneName} has no record for ${label}; falls back to public DNS` });
      return { hops, error: publicEndpointError() };
    }
    return {
      hops,
      error: {
        title: `NXDOMAIN from ${zone.zoneName}`,
        detail: `The zone is linked to ${vnet?.name} and answers for the whole namespace, but has no record for "${label}".`,
      },
    };
  }
  hops.push({
    nodeId: zone.id,
    status: 'ok',
    title: `${zone.zoneName} answers ${query} → ${formatIp(record.ip as number)}`,
    detail: `Private DNS zone linked to ${vnet?.name} (${record.origin}).`,
  });
  return { ip: record.ip as number, hops };
}
