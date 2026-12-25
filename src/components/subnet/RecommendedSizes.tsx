import { useState, type ReactElement } from 'react';
import ScrollFade from '@/components/shared/ScrollFade';
import { tableBody, tableHeadCellCompact, tableHeadRow, tableRowStriped } from '@/components/shared/tableStyles';

interface SubnetRecommendation {
  name: string;
  minPrefix: number;
  recommendedPrefix: number;
  notes: string;
}

const RECOMMENDATIONS: SubnetRecommendation[] = [
  { name: 'GatewaySubnet', minPrefix: 29, recommendedPrefix: 27, notes: '/29 only for Basic SKU. All other SKUs require /27 or larger. Use /26 with 16+ ExpressRoute circuits.' },
  { name: 'AzureFirewallSubnet', minPrefix: 26, recommendedPrefix: 26, notes: 'Fixed /26 requirement. Sufficient for all scaling scenarios.' },
  { name: 'AzureFirewallManagementSubnet', minPrefix: 26, recommendedPrefix: 26, notes: 'Always required for the Basic SKU. For Standard/Premium, required when the Management NIC is enabled (needed for forced tunneling).' },
  { name: 'AzureBastionSubnet', minPrefix: 26, recommendedPrefix: 26, notes: 'Minimum /26 required since Nov 2021. Needed for host scaling.' },
  { name: 'RouteServerSubnet', minPrefix: 26, recommendedPrefix: 26, notes: 'Dedicated subnet, minimum /26. No NSG or UDR support.' },
  { name: 'Application Gateway v2', minPrefix: 26, recommendedPrefix: 24, notes: 'No fixed minimum: 1 IP per instance + 1 private frontend + 5 reserved. Scales to 125 instances, so /24 is highly recommended.' },
  { name: 'Azure API Management', minPrefix: 29, recommendedPrefix: 27, notes: 'Classic (Developer/Premium) injection min /29, 2 IPs per scale unit. v2 tiers (Standard v2/Premium v2) need /27 and recommend /24.' },
  { name: 'Azure Container Instances', minPrefix: 29, recommendedPrefix: 24, notes: 'Delegated subnet. /29 is the technical minimum, but Microsoft says to use /24 or larger: smaller subnets cause "subnet full" deployment failures.' },
  { name: 'AKS Node Subnet', minPrefix: 24, recommendedPrefix: 22, notes: 'Highly variable. With Azure CNI Overlay (the default) or kubenet, only nodes need VNet IPs. With flat Azure CNI, every pod uses a VNet IP too.' },
  { name: 'Azure NetApp Files', minPrefix: 28, recommendedPrefix: 26, notes: 'Delegated subnet, one per VNet, size can\'t be changed later. /28 gives only 11 usable IPs. Use /25 or larger for SAP (consider /23 for large SAP HANA).' },
  { name: 'Private Endpoints', minPrefix: 29, recommendedPrefix: 27, notes: 'One IP per endpoint. Plan for growth.' },
  { name: 'VM Workloads (small)', minPrefix: 29, recommendedPrefix: 26, notes: '~59 usable IPs after Azure reservations.' },
  { name: 'VM Workloads (medium)', minPrefix: 29, recommendedPrefix: 24, notes: '~251 usable IPs. Common default choice.' },
];

export default function RecommendedSizes(): ReactElement {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div>
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-300"
        aria-expanded={isOpen}
      >
        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9 5.25h.008v.008H12v-.008z" />
        </svg>
        Recommended sizes
        <svg
          className={`h-3 w-3 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </button>

      {isOpen && (
        <div className="mt-3 overflow-hidden rounded-xl bg-white dark:bg-slate-900">
          <ScrollFade>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className={tableHeadRow}>
                  <th className={`whitespace-nowrap ${tableHeadCellCompact}`}>Subnet</th>
                  <th className={`whitespace-nowrap text-center ${tableHeadCellCompact}`}>Minimum</th>
                  <th className={`whitespace-nowrap text-center ${tableHeadCellCompact}`}>Recommended</th>
                  <th className={tableHeadCellCompact}>Notes</th>
                </tr>
              </thead>
              <tbody className={tableBody}>
                {RECOMMENDATIONS.map((rec) => (
                  <tr key={rec.name} className={tableRowStriped}>
                    <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                      {rec.name}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-center font-mono text-slate-600 dark:text-slate-400">
                      /{rec.minPrefix}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-center">
                      <span className="inline-block rounded bg-emerald-50 px-1.5 py-0.5 font-mono font-semibold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
                        /{rec.recommendedPrefix}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                      {rec.notes}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollFade>
        </div>
      )}
    </div>
  );
}
