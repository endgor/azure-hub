/**
 * Design model for the Azure network simulator.
 *
 * The design is the single source of truth: the canvas renders it, the engine
 * reads it, and it is what gets persisted (local storage today; share links and
 * Bicep export later). Keep it plain JSON.
 */

export const DESIGN_VERSION = 1;

export type ResourceKind =
  | 'vnet'
  | 'subnet'
  | 'vm'
  | 'firewall'
  | 'nva'
  | 'vpnGateway'
  | 'erGateway'
  | 'bastion'
  | 'privateEndpoint'
  | 'loadBalancer'
  | 'appGateway'
  | 'nsg'
  | 'routeTable'
  | 'natGateway'
  | 'onPremises'
  | 'internet';

/** Kinds that carry traffic (can be a trace source or destination). */
export type EndpointKind =
  | 'vm'
  | 'firewall'
  | 'nva'
  | 'vpnGateway'
  | 'erGateway'
  | 'bastion'
  | 'privateEndpoint'
  | 'loadBalancer'
  | 'appGateway'
  | 'onPremises'
  | 'internet';

export type ColorId = 'none' | 'sky' | 'violet' | 'emerald' | 'amber' | 'rose' | 'slate' | 'teal' | 'orange';

export type Protocol = 'Any' | 'TCP' | 'UDP' | 'ICMP';

export interface NsgRule {
  id: string;
  name: string;
  priority: number;
  direction: 'Inbound' | 'Outbound';
  access: 'Allow' | 'Deny';
  protocol: Protocol;
  /** CIDR, IP, `*`, or service tag (VirtualNetwork, Internet, AzureLoadBalancer). Comma separated. */
  source: string;
  destination: string;
  /** `*`, `443`, `1000-2000`, comma separated. */
  destinationPorts: string;
}

export type NextHopType = 'VirtualAppliance' | 'VirtualNetworkGateway' | 'VnetLocal' | 'Internet' | 'None';

export interface UserRoute {
  id: string;
  name: string;
  prefix: string;
  nextHopType: NextHopType;
  /** Only for VirtualAppliance. */
  nextHopIp?: string;
}

export interface FirewallRule {
  id: string;
  name: string;
  priority: number;
  action: 'Allow' | 'Deny';
  protocol: Protocol;
  source: string;
  destination: string;
  destinationPorts: string;
}

export interface LbRule {
  id: string;
  name: string;
  /** `All` is an HA ports rule (internal load balancers only): every protocol and port. */
  protocol: 'TCP' | 'UDP' | 'All';
  frontendPort: number;
  backendPort: number;
}

export interface Listener {
  id: string;
  name: string;
  protocol: 'HTTP' | 'HTTPS';
  port: number;
}

interface Base {
  name: string;
  color?: ColorId;
  notes?: string;
}

export interface VnetData extends Base {
  addressSpaces: string[];
  region: string;
}

export interface SubnetData extends Base {
  cidr: string;
  /** Default outbound access disabled (default for VNets created after March 2026). */
  privateSubnet: boolean;
}

export interface VmData extends Base {
  privateIp: string;
  publicIp: boolean;
}

export interface FirewallData extends Base {
  privateIp: string;
  rules: FirewallRule[];
}

export interface NvaData extends Base {
  privateIp: string;
  ipForwarding: boolean;
  /** Stateful appliances drop asymmetric return traffic. */
  stateful: boolean;
  publicIp: boolean;
}

export interface GatewayData extends Base {
  privateIp: string;
}

export interface BastionData extends Base {
  privateIp: string;
}

export interface PrivateEndpointData extends Base {
  privateIp: string;
  /** What the endpoint fronts, e.g. "Storage account (blob)". */
  target: string;
  /** Private endpoint network policies: when disabled, NSGs and UDRs are not applied to it. */
  networkPolicies: boolean;
}

/**
 * Standard load balancer. Inside a subnet it has an internal (private) frontend;
 * on the canvas root it is public. Backends are linked with `backend` edges.
 */
export interface LoadBalancerData extends Base {
  privateIp: string;
  publicFrontendIp: string;
  rules: LbRule[];
  /** Outbound rule: backends get internet egress through the public frontend. */
  outboundSnat: boolean;
}

/** Application Gateway v2: a layer-7 proxy in its own subnet. */
export interface AppGatewayData extends Base {
  privateIp: string;
  publicFrontend: boolean;
  listeners: Listener[];
  backendPort: number;
  waf: boolean;
}

export interface NsgData extends Base {
  rules: NsgRule[];
}

export interface RouteTableData extends Base {
  routes: UserRoute[];
  propagateGatewayRoutes: boolean;
}

export type NatGatewayData = Base;

export interface OnPremisesData extends Base {
  addressPrefixes: string[];
  /** Representative host used as trace source/destination. */
  hostIp: string;
}

export interface InternetData extends Base {
  /** Representative public host used as trace source/destination. */
  hostIp: string;
}

export interface DataByKind {
  vnet: VnetData;
  subnet: SubnetData;
  vm: VmData;
  firewall: FirewallData;
  nva: NvaData;
  vpnGateway: GatewayData;
  erGateway: GatewayData;
  bastion: BastionData;
  privateEndpoint: PrivateEndpointData;
  loadBalancer: LoadBalancerData;
  appGateway: AppGatewayData;
  nsg: NsgData;
  routeTable: RouteTableData;
  natGateway: NatGatewayData;
  onPremises: OnPremisesData;
  internet: InternetData;
}

export type AnyResourceData = DataByKind[ResourceKind];

export interface DesignNode<K extends ResourceKind = ResourceKind> {
  id: string;
  type: K;
  parentId?: string;
  position: { x: number; y: number };
  width?: number;
  height?: number;
  data: DataByKind[K];
}

export type EdgeKind = 'peering' | 'vpn' | 'expressroute' | 'association' | 'backend';

export interface PeeringData {
  allowForwardedTraffic: boolean;
  /** Which side shares its gateway with the other (gateway transit + use remote gateways). */
  gatewayTransit: 'none' | 'source' | 'target';
}

export interface ConnectionData {
  enabled: boolean;
}

export type AssociationData = Record<string, never>;

export interface EdgeDataByKind {
  peering: PeeringData;
  vpn: ConnectionData;
  expressroute: ConnectionData;
  association: AssociationData;
  backend: AssociationData;
}

export interface DesignEdge<K extends EdgeKind = EdgeKind> {
  id: string;
  type: K;
  source: string;
  target: string;
  data: EdgeDataByKind[K];
}

export interface Design {
  version: typeof DESIGN_VERSION;
  name: string;
  nodes: DesignNode[];
  edges: DesignEdge[];
}
