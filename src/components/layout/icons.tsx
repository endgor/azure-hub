import type { ComponentType, ReactElement } from 'react';
import {
  BookOpen,
  Building2,
  CircleHelp,
  GlobeLock,
  LayoutGrid,
  Moon,
  Network,
  ScanSearch,
  Server,
  ShieldCheck,
  Waypoints,
  Sun,
  Tags,
  UserCog,
  type LucideProps,
} from 'lucide-react';

export type IconKey =
  | 'dashboard'
  | 'ipLookup'
  | 'serviceTags'
  | 'privateDns'
  | 'tenant'
  | 'subnet'
  | 'networkSim'
  | 'vmPricing'
  | 'rbac'
  | 'entraId'
  | 'guides'
  | 'github'
  | 'help';

const lucide = (Icon: ComponentType<LucideProps>) => function LucideIcon(active: boolean) {
  return (
    <Icon
      aria-hidden="true"
      strokeWidth={active ? 2.25 : 1.9}
      className="h-5 w-5 text-current transition-[stroke-width]"
    />
  );
};

export const ICONS: Record<IconKey, (active: boolean) => ReactElement> = {
  dashboard: lucide(LayoutGrid),
  ipLookup: lucide(ScanSearch),
  serviceTags: lucide(Tags),
  privateDns: lucide(GlobeLock),
  tenant: lucide(Building2),
  subnet: lucide(Network),
  networkSim: lucide(Waypoints),
  vmPricing: lucide(Server),
  rbac: lucide(ShieldCheck),
  entraId: lucide(UserCog),
  guides: lucide(BookOpen),
  github: (active: boolean) => (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`h-5 w-5 transition-colors ${active ? 'text-slate-700 dark:text-slate-300' : 'text-current'}`}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M12 2C6.48 2 2 6.58 2 12.26c0 4.51 2.87 8.33 6.84 9.68.5.09.68-.23.68-.5 0-.24-.01-.87-.01-1.71-2.78.62-3.37-1.36-3.37-1.36-.45-1.17-1.11-1.48-1.11-1.48-.91-.62.07-.61.07-.61 1 .07 1.53 1.05 1.53 1.05.89 1.56 2.35 1.11 2.92.85.09-.67.35-1.11.64-1.37-2.22-.26-4.56-1.12-4.56-4.99 0-1.1.39-1.99 1.03-2.7-.1-.25-.45-1.28.1-2.67 0 0 .84-.27 2.75 1.03a9.3 9.3 0 012.5-.35c.85 0 1.7.12 2.5.35 1.9-1.3 2.74-1.03 2.74-1.03.55 1.39.2 2.42.1 2.67.64.7 1.03 1.6 1.03 2.7 0 3.88-2.34 4.73-4.57 4.99.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.6.68.5A10.06 10.06 0 0022 12.26C22 6.58 17.52 2 12 2z"
      />
    </svg>
  ),
  help: lucide(CircleHelp),
};

export const SunIcon = () => <Sun aria-hidden="true" strokeWidth={1.9} className="h-5 w-5 text-current" />;

export const MoonIcon = () => <Moon aria-hidden="true" strokeWidth={1.9} className="h-5 w-5 text-current" />;
