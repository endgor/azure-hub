import type { TraceRequest } from './trace';
import {
  DESIGN_VERSION,
  type ColorId,
  type DataByKind,
  type Design,
  type DesignEdge,
  type DesignNode,
  type EdgeDataByKind,
  type EdgeKind,
  type FirewallRule,
  type LbRule,
  type NsgRule,
  type ResourceKind,
  type UserRoute,
} from './types';

export interface SuggestedTrace extends TraceRequest {
  label: string;
  expect: 'allowed' | 'blocked' | 'asymmetric';
}

export interface Example {
  id: string;
  title: string;
  description: string;
  traces: SuggestedTrace[];
  /** Validation errors the example contains on purpose (matched by substring). */
  knownErrors?: string[];
  build: () => Design;
}

class Builder {
  nodes: DesignNode[] = [];
  edges: DesignEdge[] = [];

  node<K extends ResourceKind>(
    type: K,
    id: string,
    data: DataByKind[K],
    position: [number, number],
    options: { parentId?: string; size?: [number, number] } = {}
  ) {
    this.nodes.push({
      id,
      type,
      parentId: options.parentId,
      position: { x: position[0], y: position[1] },
      ...(options.size ? { width: options.size[0], height: options.size[1] } : {}),
      data,
    } as DesignNode);
    return id;
  }

  vnet(id: string, name: string, space: string, position: [number, number], size: [number, number], color?: ColorId) {
    return this.node('vnet', id, { name, addressSpaces: [space], region: 'westeurope', color }, position, { size });
  }

  subnet(id: string, vnetId: string, name: string, cidr: string, position: [number, number], size: [number, number] = [250, 170]) {
    return this.node('subnet', id, { name, cidr, privateSubnet: true }, position, { parentId: vnetId, size });
  }

  edge<K extends EdgeKind>(type: K, source: string, target: string, data: EdgeDataByKind[K]) {
    this.edges.push({ id: `e-${source}-${target}`, type, source, target, data } as DesignEdge);
  }

  attach(source: string, target: string) {
    this.edge('association', source, target, {});
  }

  design(name: string): Design {
    return { version: DESIGN_VERSION, name, nodes: this.nodes, edges: this.edges };
  }
}

const nsgRule = (
  name: string,
  priority: number,
  direction: NsgRule['direction'],
  access: NsgRule['access'],
  protocol: NsgRule['protocol'],
  source: string,
  destination: string,
  destinationPorts: string
): NsgRule => ({ id: `${name}-${priority}`, name, priority, direction, access, protocol, source, destination, destinationPorts });

const fwRule = (
  name: string,
  priority: number,
  action: FirewallRule['action'],
  protocol: FirewallRule['protocol'],
  source: string,
  destination: string,
  destinationPorts: string
): FirewallRule => ({ id: `${name}-${priority}`, name, priority, action, protocol, source, destination, destinationPorts });

const udr = (name: string, prefix: string, nextHopType: UserRoute['nextHopType'], nextHopIp?: string): UserRoute => ({
  id: name,
  name,
  prefix,
  nextHopType,
  nextHopIp,
});

const RESOURCE_IN_SUBNET: [number, number] = [73, 56];

const lbRule = (name: string, protocol: LbRule['protocol'], frontendPort: number, backendPort: number): LbRule => ({
  id: name,
  name,
  protocol,
  frontendPort,
  backendPort,
});

/** Hub (firewall + VPN gateway), two spokes, on-premises. Optionally without the GatewaySubnet UDR. */
function hubAndSpoke(withGatewayUdr: boolean, twoSpokes: boolean): Builder {
  const b = new Builder();
  b.vnet('hub', 'vnet-hub', '10.0.0.0/16', [420, 40], [560, 260], 'sky');
  b.subnet('hub-fw', 'hub', 'AzureFirewallSubnet', '10.0.1.0/26', [20, 60]);
  b.subnet('hub-gw', 'hub', 'GatewaySubnet', '10.0.2.0/27', [290, 60]);
  b.node(
    'firewall',
    'fw',
    {
      name: 'afw-hub',
      privateIp: '10.0.1.4',
      rules: [
        fwRule('allow-spoke-to-spoke', 100, 'Allow', 'Any', '10.1.0.0/16,10.2.0.0/16', '10.1.0.0/16,10.2.0.0/16', '*'),
        fwRule('allow-onprem-to-azure', 200, 'Allow', 'Any', '192.168.0.0/16', '10.0.0.0/8', '*'),
        fwRule('allow-azure-to-onprem', 210, 'Allow', 'Any', '10.0.0.0/8', '192.168.0.0/16', '*'),
        fwRule('allow-web-out', 300, 'Allow', 'TCP', '10.0.0.0/8', '*', '80,443'),
      ],
    },
    RESOURCE_IN_SUBNET,
    { parentId: 'hub-fw' }
  );
  b.node('vpnGateway', 'vpngw', { name: 'vpngw-hub', privateIp: '10.0.2.4' }, RESOURCE_IN_SUBNET, { parentId: 'hub-gw' });

  b.vnet('spoke1', 'vnet-spoke1', '10.1.0.0/16', [120, 460], [300, 250], 'violet');
  b.subnet('spoke1-app', 'spoke1', 'snet-app', '10.1.1.0/24', [25, 60]);
  b.node('vm', 'vm1', { name: 'vm-app1', privateIp: '10.1.1.4', publicIp: false }, RESOURCE_IN_SUBNET, { parentId: 'spoke1-app' });
  b.edge('peering', 'hub', 'spoke1', { allowForwardedTraffic: true, gatewayTransit: 'source' });

  if (twoSpokes) {
    b.vnet('spoke2', 'vnet-spoke2', '10.2.0.0/16', [980, 460], [300, 250], 'violet');
    b.subnet('spoke2-app', 'spoke2', 'snet-app', '10.2.1.0/24', [25, 60]);
    b.node('vm', 'vm2', { name: 'vm-app2', privateIp: '10.2.1.4', publicIp: false }, RESOURCE_IN_SUBNET, { parentId: 'spoke2-app' });
    b.edge('peering', 'hub', 'spoke2', { allowForwardedTraffic: true, gatewayTransit: 'source' });
  }

  b.node(
    'routeTable',
    'rt-spokes',
    { name: 'rt-spokes', propagateGatewayRoutes: false, routes: [udr('default-to-firewall', '0.0.0.0/0', 'VirtualAppliance', '10.0.1.4')] },
    [640, 520]
  );
  b.attach('rt-spokes', 'spoke1-app');
  if (twoSpokes) b.attach('rt-spokes', 'spoke2-app');

  if (withGatewayUdr) {
    b.node(
      'routeTable',
      'rt-gateway',
      {
        name: 'rt-gatewaysubnet',
        propagateGatewayRoutes: true,
        routes: [
          udr('spoke1-via-firewall', '10.1.0.0/16', 'VirtualAppliance', '10.0.1.4'),
          ...(twoSpokes ? [udr('spoke2-via-firewall', '10.2.0.0/16', 'VirtualAppliance', '10.0.1.4')] : []),
        ],
      },
      [1080, 200]
    );
    b.attach('rt-gateway', 'hub-gw');
  }

  b.node('onPremises', 'onprem', { name: 'Datacenter', addressPrefixes: ['192.168.0.0/16'], hostIp: '192.168.1.10', color: 'amber' }, [1100, 40]);
  b.edge('vpn', 'vpngw', 'onprem', { enabled: true });
  b.node('internet', 'internet', { name: 'Internet', hostIp: '203.0.113.10' }, [180, 120]);
  return b;
}

export const EXAMPLES: Example[] = [
  {
    id: 'hub-spoke-firewall',
    title: 'Hub and spoke with Azure Firewall',
    description:
      'Classic landing zone: spokes send everything to the hub firewall, and the GatewaySubnet sends spoke traffic back through it, so both directions are inspected.',
    traces: [
      { label: 'Spoke to spoke over HTTPS', sourceId: 'vm1', destinationId: 'vm2', protocol: 'TCP', port: 443, expect: 'allowed' },
      { label: 'On-premises to spoke', sourceId: 'onprem', destinationId: 'vm1', protocol: 'TCP', port: 3389, expect: 'allowed' },
      { label: 'Spoke to internet (web)', sourceId: 'vm1', destinationId: 'internet', protocol: 'TCP', port: 443, expect: 'allowed' },
      { label: 'Spoke to internet (SSH, no rule)', sourceId: 'vm2', destinationId: 'internet', protocol: 'TCP', port: 22, expect: 'blocked' },
    ],
    build: () => hubAndSpoke(true, true).design('Hub and spoke with Azure Firewall'),
  },
  {
    id: 'asymmetric',
    title: 'Asymmetric routing trap',
    description:
      'Same hub, but the GatewaySubnet has no route table. On-premises traffic reaches the spoke directly, while replies go through the firewall, which drops them.',
    traces: [
      { label: 'On-premises to spoke VM', sourceId: 'onprem', destinationId: 'vm1', protocol: 'TCP', port: 3389, expect: 'asymmetric' },
      { label: 'Spoke VM to on-premises', sourceId: 'vm1', destinationId: 'onprem', protocol: 'TCP', port: 445, expect: 'asymmetric' },
    ],
    build: () => hubAndSpoke(false, false).design('Asymmetric routing trap'),
  },
  {
    id: 'three-tier-nsg',
    title: 'Three-tier app with NSGs',
    description:
      'Web, app and database subnets. Only the app tier may reach SQL, and only HTTPS is open from the internet to the web tier.',
    traces: [
      { label: 'Internet to web over HTTPS', sourceId: 'internet', destinationId: 'web', protocol: 'TCP', port: 443, expect: 'allowed' },
      { label: 'Internet to web over SSH', sourceId: 'internet', destinationId: 'web', protocol: 'TCP', port: 22, expect: 'blocked' },
      { label: 'App tier to SQL', sourceId: 'app', destinationId: 'db', protocol: 'TCP', port: 1433, expect: 'allowed' },
      { label: 'Web tier straight to SQL', sourceId: 'web', destinationId: 'db', protocol: 'TCP', port: 1433, expect: 'blocked' },
    ],
    build: () => {
      const b = new Builder();
      b.vnet('vnet', 'vnet-shop', '10.10.0.0/16', [300, 80], [860, 270], 'emerald');
      b.subnet('snet-web', 'vnet', 'snet-web', '10.10.1.0/24', [20, 70]);
      b.subnet('snet-app', 'vnet', 'snet-app', '10.10.2.0/24', [305, 70]);
      b.subnet('snet-db', 'vnet', 'snet-db', '10.10.3.0/24', [590, 70]);
      b.node('vm', 'web', { name: 'vm-web', privateIp: '10.10.1.4', publicIp: true }, RESOURCE_IN_SUBNET, { parentId: 'snet-web' });
      b.node('vm', 'app', { name: 'vm-app', privateIp: '10.10.2.4', publicIp: false }, RESOURCE_IN_SUBNET, { parentId: 'snet-app' });
      b.node('vm', 'db', { name: 'vm-sql', privateIp: '10.10.3.4', publicIp: false }, RESOURCE_IN_SUBNET, { parentId: 'snet-db' });
      b.node(
        'nsg',
        'nsg-web',
        { name: 'nsg-web', rules: [nsgRule('allow-https-in', 100, 'Inbound', 'Allow', 'TCP', 'Internet', '*', '443')] },
        [380, 420]
      );
      b.node(
        'nsg',
        'nsg-db',
        {
          name: 'nsg-db',
          rules: [
            nsgRule('allow-sql-from-app', 100, 'Inbound', 'Allow', 'TCP', '10.10.2.0/24', '*', '1433'),
            nsgRule('deny-vnet-in', 200, 'Inbound', 'Deny', 'Any', 'VirtualNetwork', '*', '*'),
          ],
        },
        [940, 420]
      );
      b.attach('nsg-web', 'snet-web');
      b.attach('nsg-db', 'snet-db');
      b.node('internet', 'internet', { name: 'Internet', hostIp: '198.51.100.20' }, [80, 160]);
      return b.design('Three-tier app with NSGs');
    },
  },
  {
    id: 'outbound',
    title: 'Outbound internet: three ways to get it wrong',
    description:
      'One subnet uses a NAT gateway, one is private with no egress, and one force-tunnels to an NVA IP that does not exist.',
    traces: [
      { label: 'Through NAT gateway', sourceId: 'vm-nat', destinationId: 'internet', protocol: 'TCP', port: 443, expect: 'allowed' },
      { label: 'Private subnet, no egress', sourceId: 'vm-private', destinationId: 'internet', protocol: 'TCP', port: 443, expect: 'blocked' },
      { label: 'Route to a missing NVA', sourceId: 'vm-blackhole', destinationId: 'internet', protocol: 'TCP', port: 443, expect: 'blocked' },
    ],
    knownErrors: ['which nothing owns'],
    build: () => {
      const b = new Builder();
      b.vnet('vnet', 'vnet-egress', '10.20.0.0/16', [300, 80], [1130, 270], 'slate');
      b.subnet('snet-nat', 'vnet', 'snet-nat', '10.20.1.0/24', [20, 70]);
      b.subnet('snet-private', 'vnet', 'snet-private', '10.20.2.0/24', [300, 70]);
      b.subnet('snet-forced', 'vnet', 'snet-forced', '10.20.3.0/24', [580, 70]);
      b.subnet('snet-nva', 'vnet', 'snet-nva', '10.20.4.0/24', [860, 70]);
      b.node('vm', 'vm-nat', { name: 'vm-nat', privateIp: '10.20.1.4', publicIp: false }, RESOURCE_IN_SUBNET, { parentId: 'snet-nat' });
      b.node('vm', 'vm-private', { name: 'vm-private', privateIp: '10.20.2.4', publicIp: false }, RESOURCE_IN_SUBNET, { parentId: 'snet-private' });
      b.node('vm', 'vm-blackhole', { name: 'vm-forced', privateIp: '10.20.3.4', publicIp: false }, RESOURCE_IN_SUBNET, { parentId: 'snet-forced' });
      b.node(
        'nva',
        'nva',
        { name: 'nva-router', privateIp: '10.20.4.4', ipForwarding: true, stateful: true, publicIp: true },
        RESOURCE_IN_SUBNET,
        { parentId: 'snet-nva' }
      );
      b.node('natGateway', 'natgw', { name: 'natgw-egress' }, [380, 420]);
      b.attach('natgw', 'snet-nat');
      b.node(
        'routeTable',
        'rt-forced',
        { name: 'rt-forced', propagateGatewayRoutes: true, routes: [udr('default-to-nva', '0.0.0.0/0', 'VirtualAppliance', '10.20.4.5')] },
        [940, 420]
      );
      b.attach('rt-forced', 'snet-forced');
      b.node('internet', 'internet', { name: 'Internet', hostIp: '203.0.113.10' }, [80, 160]);
      return b.design('Outbound internet');
    },
  },
];

EXAMPLES.push(
  {
    id: 'public-lb',
    title: 'Load-balanced web tier',
    description:
      'A public load balancer in front of two web VMs. One VM has a NIC NSG with a catch-all deny that also blocks health probes, so it silently drops out of rotation.',
    traces: [
      { label: 'Internet to the load balancer (HTTPS)', sourceId: 'internet', destinationId: 'lb-web', protocol: 'TCP', port: 443, expect: 'allowed' },
      { label: 'Internet to the load balancer (SSH)', sourceId: 'internet', destinationId: 'lb-web', protocol: 'TCP', port: 22, expect: 'blocked' },
      { label: 'Web VM outbound via LB outbound rule', sourceId: 'web1', destinationId: 'internet', protocol: 'TCP', port: 443, expect: 'allowed' },
    ],
    build: () => {
      const b = new Builder();
      b.vnet('vnet', 'vnet-web', '10.30.0.0/16', [420, 80], [420, 270], 'sky');
      b.subnet('snet-web', 'vnet', 'snet-web', '10.30.1.0/24', [20, 70], [380, 170]);
      b.node('vm', 'web1', { name: 'vm-web1', privateIp: '10.30.1.4', publicIp: false }, [40, 56], { parentId: 'snet-web' });
      b.node('vm', 'web2', { name: 'vm-web2', privateIp: '10.30.1.5', publicIp: false }, [230, 56], { parentId: 'snet-web' });
      b.node(
        'loadBalancer',
        'lb-web',
        {
          name: 'lb-web',
          privateIp: '',
          publicFrontendIp: '20.50.10.4',
          rules: [lbRule('http', 'TCP', 80, 80), lbRule('https', 'TCP', 443, 443)],
          outboundSnat: true,
          color: 'sky',
        },
        [220, 160]
      );
      b.edge('backend', 'lb-web', 'web1', {});
      b.edge('backend', 'lb-web', 'web2', {});
      b.node('nsg', 'nsg-web', { name: 'nsg-web', rules: [nsgRule('allow-web-in', 100, 'Inbound', 'Allow', 'TCP', 'Internet', '*', '80,443')] }, [480, 430]);
      b.attach('nsg-web', 'snet-web');
      b.node(
        'nsg',
        'nsg-web2-nic',
        {
          name: 'nsg-web2-nic',
          rules: [
            nsgRule('allow-https-in', 100, 'Inbound', 'Allow', 'TCP', 'Internet', '*', '443'),
            nsgRule('deny-everything-else', 4000, 'Inbound', 'Deny', 'Any', '*', '*', '*'),
          ],
        },
        [700, 430]
      );
      b.attach('nsg-web2-nic', 'web2');
      b.node('internet', 'internet', { name: 'Internet', hostIp: '198.51.100.20' }, [20, 160]);
      return b.design('Load-balanced web tier');
    },
  },
  {
    id: 'ha-nva',
    title: 'HA NVAs behind an internal load balancer',
    description:
      'Spoke traffic is routed to an internal load balancer with an HA ports rule, which spreads it over two NVAs. One NVA was deployed without IP forwarding and is skipped.',
    traces: [
      { label: 'Spoke VM to internet (HTTPS)', sourceId: 'vm-app', destinationId: 'internet', protocol: 'TCP', port: 443, expect: 'allowed' },
      { label: 'Spoke VM to internet (NTP)', sourceId: 'vm-app', destinationId: 'internet', protocol: 'UDP', port: 123, expect: 'allowed' },
    ],
    build: () => {
      const b = new Builder();
      b.vnet('hub', 'vnet-hub', '10.40.0.0/16', [420, 40], [560, 270], 'sky');
      b.subnet('snet-nva', 'hub', 'snet-nva', '10.40.1.0/24', [20, 70], [520, 170]);
      b.node('nva', 'nva1', { name: 'nva-1', privateIp: '10.40.1.4', ipForwarding: true, stateful: true, publicIp: true }, [30, 56], { parentId: 'snet-nva' });
      b.node('nva', 'nva2', { name: 'nva-2', privateIp: '10.40.1.5', ipForwarding: false, stateful: true, publicIp: true }, [210, 56], { parentId: 'snet-nva' });
      b.node(
        'loadBalancer',
        'ilb',
        { name: 'ilb-nva', privateIp: '10.40.1.20', publicFrontendIp: '', rules: [lbRule('ha-ports', 'All', 0, 0)], outboundSnat: false },
        [390, 56],
        { parentId: 'snet-nva' }
      );
      b.edge('backend', 'ilb', 'nva1', {});
      b.edge('backend', 'ilb', 'nva2', {});
      b.vnet('spoke', 'vnet-spoke', '10.41.0.0/16', [470, 440], [300, 250], 'violet');
      b.subnet('spoke-app', 'spoke', 'snet-app', '10.41.1.0/24', [25, 60]);
      b.node('vm', 'vm-app', { name: 'vm-app', privateIp: '10.41.1.4', publicIp: false }, RESOURCE_IN_SUBNET, { parentId: 'spoke-app' });
      b.edge('peering', 'hub', 'spoke', { allowForwardedTraffic: true, gatewayTransit: 'none' });
      b.node(
        'routeTable',
        'rt-spoke',
        { name: 'rt-spoke', propagateGatewayRoutes: true, routes: [udr('default-to-ilb', '0.0.0.0/0', 'VirtualAppliance', '10.40.1.20')] },
        [860, 520]
      );
      b.attach('rt-spoke', 'spoke-app');
      b.node('internet', 'internet', { name: 'Internet', hostIp: '203.0.113.10' }, [180, 120]);
      return b.design('HA NVAs behind an internal load balancer');
    },
  },
  {
    id: 'app-gateway',
    title: 'Application Gateway in front of private servers',
    description:
      'An Application Gateway terminates HTTPS and opens new connections to private VMs on port 8080. The app subnet only accepts traffic from the gateway subnet.',
    traces: [
      { label: 'Internet to the gateway (HTTPS)', sourceId: 'internet', destinationId: 'agw', protocol: 'TCP', port: 443, expect: 'allowed' },
      { label: 'Internet to the gateway (HTTP, no listener)', sourceId: 'internet', destinationId: 'agw', protocol: 'TCP', port: 80, expect: 'blocked' },
      { label: 'Internet straight to a VM', sourceId: 'internet', destinationId: 'app1', protocol: 'TCP', port: 8080, expect: 'blocked' },
    ],
    build: () => {
      const b = new Builder();
      b.vnet('vnet', 'vnet-app', '10.50.0.0/16', [320, 80], [700, 270], 'violet');
      b.subnet('snet-agw', 'vnet', 'snet-agw', '10.50.0.0/24', [20, 70], [250, 170]);
      b.subnet('snet-app', 'vnet', 'snet-app', '10.50.1.0/24', [300, 70], [380, 170]);
      b.node(
        'appGateway',
        'agw',
        { name: 'agw-web', privateIp: '10.50.0.4', publicFrontend: true, listeners: [{ id: 'https', name: 'https', protocol: 'HTTPS', port: 443 }], backendPort: 8080, waf: true },
        RESOURCE_IN_SUBNET,
        { parentId: 'snet-agw' }
      );
      b.node('vm', 'app1', { name: 'vm-app1', privateIp: '10.50.1.4', publicIp: false }, [40, 56], { parentId: 'snet-app' });
      b.node('vm', 'app2', { name: 'vm-app2', privateIp: '10.50.1.5', publicIp: false }, [230, 56], { parentId: 'snet-app' });
      b.edge('backend', 'agw', 'app1', {});
      b.edge('backend', 'agw', 'app2', {});
      b.node(
        'nsg',
        'nsg-agw',
        {
          name: 'nsg-agw',
          rules: [
            nsgRule('allow-gateway-manager', 100, 'Inbound', 'Allow', 'TCP', 'GatewayManager', '*', '65200-65535'),
            nsgRule('allow-https-in', 110, 'Inbound', 'Allow', 'TCP', 'Internet', '*', '443'),
          ],
        },
        [380, 430]
      );
      b.attach('nsg-agw', 'snet-agw');
      b.node(
        'nsg',
        'nsg-app',
        {
          name: 'nsg-app',
          rules: [
            nsgRule('allow-from-gateway', 100, 'Inbound', 'Allow', 'TCP', '10.50.0.0/24', '*', '8080'),
            nsgRule('deny-vnet-in', 200, 'Inbound', 'Deny', 'Any', 'VirtualNetwork', '*', '*'),
          ],
        },
        [760, 430]
      );
      b.attach('nsg-app', 'snet-app');
      b.node('internet', 'internet', { name: 'Internet', hostIp: '198.51.100.20' }, [100, 160]);
      return b.design('Application Gateway in front of private servers');
    },
  }
);

export function getExample(id: string): Example | undefined {
  return EXAMPLES.find((example) => example.id === id);
}
