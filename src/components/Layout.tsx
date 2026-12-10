import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useLocalStorageBoolean } from '@/hooks/useLocalStorageState';
import { useSwipeDrawer } from '@/hooks/useSwipeDrawer';
import { SEOHead } from './layout/SEOHead';
import { Sidebar, type NavSection } from './layout/Sidebar';
import { ICONS } from './layout/icons';
import { ThemeToggle } from './layout/ThemeToggle';
import { LogoMark } from './layout/LogoMark';
import { Compass } from 'lucide-react';
import PageTour, { type TourConfig } from './tour/PageTour';
import { shouldAutoStartTour } from './tour/tourStorage';

interface BreadcrumbItem {
  name: string;
  url: string;
}

interface ToolSchema {
  name: string;
  applicationCategory: string;
  operatingSystem?: string;
  offers?: {
    price: string;
    priceCurrency?: string;
  };
}

interface ArticleSchema {
  headline: string;
  description: string;
  datePublished: string;
  dateModified?: string;
  author?: string;
}

interface LayoutProps {
  title?: string;
  description?: string;
  keywords?: string[];
  noIndex?: boolean;
  breadcrumbs?: BreadcrumbItem[];
  toolSchema?: ToolSchema;
  articleSchema?: ArticleSchema;
  canonicalUrl?: string; // Allow pages to override canonical URL for dynamic routes
  /** Optional guided tour; auto-starts on the first visit and can be replayed from the top bar. */
  tour?: TourConfig;
  children: ReactNode;
}

const DEFAULT_TITLE = 'Azure Hub';
const DEFAULT_DESCRIPTION =
  'Azure Hub delivers Azure IP lookup, tenant discovery, service tag exploration, and subnet planning tools for cloud architects and administrators.';
const DEFAULT_KEYWORDS = ['Azure tools', 'Azure Hub'];

const NAV_SECTIONS: NavSection[] = [
  {
    label: 'Overview',
    items: [
      {
        label: 'Dashboard',
        href: '/',
        icon: 'dashboard'
      }
    ]
  },
  {
    label: 'Networking',
    items: [
      {
        label: 'IP Lookup',
        href: '/tools/ip-lookup/',
        icon: 'ipLookup'
      },
      {
        label: 'Service Tags',
        href: '/tools/service-tags/',
        icon: 'serviceTags'
      },
      {
        label: 'Private DNS Zones',
        href: '/tools/private-dns-zones/',
        icon: 'privateDns'
      },
      {
        label: 'Subnet Calculator',
        href: '/tools/subnet-calculator/',
        icon: 'subnet'
      },
      {
        label: 'Network Simulator',
        href: '/tools/network-simulator/',
        icon: 'networkSim',
        comingSoon: true
      }
    ]
  },
  {
    label: 'Compute',
    items: [
      {
        label: 'VM Pricing',
        href: '/tools/vm-pricing/',
        icon: 'vmPricing'
      }
    ]
  },
  {
    label: 'Identity',
    items: [
      {
        label: 'Tenant Lookup',
        href: '/tools/tenant-lookup/',
        icon: 'tenant'
      },
      {
        label: 'Azure RBAC Calculator',
        href: '/tools/azure-rbac-calculator/',
        icon: 'rbac'
      },
      {
        label: 'Entra ID Roles Calculator',
        href: '/tools/entraid-roles-calculator/',
        icon: 'entraId'
      }
    ]
  },
  {
    label: 'Resources',
    items: [
      {
        label: 'Guides',
        href: '/guides/',
        icon: 'guides'
      }
    ]
  }
];

export default function Layout({
  title = DEFAULT_TITLE,
  description = DEFAULT_DESCRIPTION,
  keywords = DEFAULT_KEYWORDS,
  noIndex = false,
  breadcrumbs,
  toolSchema,
  articleSchema,
  canonicalUrl,
  tour,
  children
}: LayoutProps) {
  const router = useRouter();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const handleSwipeOpen = useCallback(() => setIsMobileMenuOpen(true), []);
  const handleSwipeClose = useCallback(() => setIsMobileMenuOpen(false), []);

  useSwipeDrawer({
    isOpen: isMobileMenuOpen,
    onOpen: handleSwipeOpen,
    onClose: handleSwipeClose,
  });

  // Initialize dark mode - always start with false during SSR to avoid hydration mismatch
  // The actual preference will be applied after mount via useEffect
  const [isDarkMode, setIsDarkMode] = useLocalStorageBoolean('theme-dark', false);

  // Toggle dark class and theme-color meta tag when theme changes
  useEffect(() => {
    if (typeof window === 'undefined') return;

    document.documentElement.classList.toggle('dark', isDarkMode);

    // Update theme-color meta tag
    const themeColor = isDarkMode ? '#111112' : '#f2f4f7';
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', themeColor);
    }
  }, [isDarkMode]);

  const [isTourOpen, setIsTourOpen] = useState(false);
  const tourId = tour?.id;

  // Auto-start the page tour on the first visit, once the page has had a moment to render.
  useEffect(() => {
    setIsTourOpen(false);
    if (!tourId || !shouldAutoStartTour(tourId)) return;
    const timer = window.setTimeout(() => setIsTourOpen(true), 700);
    return () => window.clearTimeout(timer);
  }, [tourId]);

  const closeTour = useCallback(() => setIsTourOpen(false), []);

  const tourButton = tour ? (
    <button
      type="button"
      data-tour="tour-replay"
      onClick={() => {
        setIsMobileMenuOpen(false);
        setIsTourOpen(true);
      }}
      aria-label="Take a tour of this page"
      title="Take a tour of this page"
      className="press flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-900/[0.05] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-white/[0.06] dark:hover:text-slate-200"
    >
      <Compass aria-hidden="true" strokeWidth={1.9} className="h-5 w-5" />
    </button>
  ) : null;

  // Close mobile menu when route changes
  useEffect(() => {
    const handleRouteChange = () => setIsMobileMenuOpen(false);
    router.events.on('routeChangeComplete', handleRouteChange);
    return () => {
      router.events.off('routeChangeComplete', handleRouteChange);
    };
  }, [router.events]);

  const meta = useMemo(() => {
    const pageTitle = title.includes(DEFAULT_TITLE) ? title : `${title} · Azure Hub`;

    // Use provided canonicalUrl if available (for dynamic routes), otherwise auto-generate
    let finalCanonicalUrl: string;

    if (canonicalUrl) {
      // Page provided explicit canonical URL
      finalCanonicalUrl = canonicalUrl;
    } else {
      // Auto-generate from router.asPath, stripping query params and hash
      // Note: This works for static routes, but dynamic routes should pass explicit canonicalUrl
      const pathWithoutQuery = router.asPath.split('?')[0].split('#')[0];
      // Normalize trailing slash: remove existing one (if any) before appending
      const pathWithoutTrailingSlash = pathWithoutQuery.replace(/\/$/, '');
      const cleanPath = pathWithoutTrailingSlash === '' ? '/' : `${pathWithoutTrailingSlash}/`;
      finalCanonicalUrl = `https://azurehub.org${cleanPath}`;
    }

    return {
      title: pageTitle,
      description,
      url: finalCanonicalUrl,
      keywords
    };
  }, [description, keywords, router.asPath, title, canonicalUrl]);

  const structuredData = useMemo(
    () => ({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'Azure Hub',
      url: 'https://azurehub.org',
      description
    }),
    [description]
  );

  const breadcrumbSchema = useMemo(() => {
    if (!breadcrumbs || breadcrumbs.length === 0) {
      return null;
    }

    return {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: breadcrumbs.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: item.name,
        item: item.url
      }))
    };
  }, [breadcrumbs]);

  const applicationSchema = useMemo(() => {
    if (!toolSchema) {
      return null;
    }

    return {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: toolSchema.name,
      applicationCategory: toolSchema.applicationCategory,
      operatingSystem: toolSchema.operatingSystem || 'Web Browser',
      offers: {
        '@type': 'Offer',
        price: toolSchema.offers?.price || '0',
        priceCurrency: toolSchema.offers?.priceCurrency || 'USD'
      },
      url: meta.url,
      description: description,
      author: {
        '@type': 'Organization',
        name: 'Azure Hub'
      }
    };
  }, [toolSchema, meta.url, description]);

  const articleStructuredData = useMemo(() => {
    if (!articleSchema) {
      return null;
    }

    return {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: articleSchema.headline,
      description: articleSchema.description,
      datePublished: articleSchema.datePublished,
      dateModified: articleSchema.dateModified || articleSchema.datePublished,
      author: {
        '@type': 'Organization',
        name: articleSchema.author || 'Azure Hub',
        url: 'https://azurehub.org'
      },
      publisher: {
        '@type': 'Organization',
        name: 'Azure Hub',
        url: 'https://azurehub.org',
        logo: {
          '@type': 'ImageObject',
          url: 'https://azurehub.org/favicons/android-chrome-512x512.png'
        }
      },
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': meta.url
      }
    };
  }, [articleSchema, meta.url]);

  const matchRoute = (href: string) => {
    if (!href.startsWith('/')) {
      return false;
    }
    if (href === '/') {
      return router.pathname === '/';
    }
    const normalizedHref = href.replace(/\/+$/, '');
    const normalizedPath = router.pathname.replace(/\/+$/, '');
    return normalizedPath === normalizedHref || normalizedPath.startsWith(`${normalizedHref}/`);
  };

  // Prepare JSON-LD schemas array
  const jsonLd = useMemo(() => {
    const schemas: Array<Record<string, unknown>> = [structuredData];
    if (breadcrumbSchema) schemas.push(breadcrumbSchema);
    if (applicationSchema) schemas.push(applicationSchema);
    if (articleStructuredData) schemas.push(articleStructuredData);
    return schemas;
  }, [structuredData, breadcrumbSchema, applicationSchema, articleStructuredData]);

  return (
    <>
      <SEOHead
        title={meta.title}
        description={meta.description}
        url={meta.url}
        keywords={meta.keywords}
        noIndex={noIndex}
        jsonLd={jsonLd}
      />

      <div className="min-h-screen bg-[var(--page-bg)] text-slate-900 transition-colors dark:text-slate-100">
        <div className="flex min-h-screen md:h-screen md:overflow-hidden">
          <Sidebar
            isMobileMenuOpen={isMobileMenuOpen}
            onMobileMenuClose={() => setIsMobileMenuOpen(false)}
            matchRoute={matchRoute}
            navSections={NAV_SECTIONS}
          />

          <div className="flex min-w-0 flex-1 flex-col">
            {/* Desktop top-right utility bar */}
            <div className="hidden md:flex items-center justify-end px-6 pt-4">
              <div className="flex items-center gap-0.5 rounded-full bg-[var(--surface-bg)] p-1 shadow-soft-sm">
              {tourButton}
              <Link
                href="https://github.com/endgor/azure-hub"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open the Azure Hub GitHub repository"
                className="group inline-flex"
              >
                <span className="press flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-900/[0.05] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-white/[0.06] dark:hover:text-slate-200">
                  {ICONS.github(false)}
                </span>
              </Link>
              <Link href="/about/" aria-label="About Azure Hub" className="group inline-flex">
                <span className="press flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-900/[0.05] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-white/[0.06] dark:hover:text-slate-200">
                  {ICONS.help(false)}
                </span>
              </Link>
              <ThemeToggle isDarkMode={isDarkMode} onToggle={() => setIsDarkMode((prev) => !prev)} />
              </div>
            </div>

            {/* Mobile header with hamburger button */}
            <div className="sticky top-3 z-30 mx-3 mt-3 flex items-center gap-3 rounded-full bg-[var(--surface-bg)]/90 py-1.5 pl-1.5 pr-2 shadow-soft backdrop-blur-xl sm:gap-4 md:hidden">
              <button
                type="button"
                className="press flex h-10 w-10 items-center justify-center rounded-full surface-well text-slate-500 hover:text-slate-700 dark:text-slate-200 dark:hover:text-slate-100"
                onClick={() => setIsMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                data-tour="sidebar-nav"
              >
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="h-5 w-5 text-current"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <Link href="/" className="flex items-center gap-2.5" aria-label="Azure Hub home">
                <LogoMark className="h-5 w-auto shrink-0 text-sky-600 dark:text-sky-500" />
                <span className="whitespace-nowrap text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                  <span className="text-sky-600">Azure</span> Hub
                </span>
              </Link>
              <div className="ml-auto flex items-center gap-0.5 sm:gap-2">
                {tourButton}
                <Link
                  href="https://github.com/endgor/azure-hub"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="GitHub repository"
                  className={`group ${tour ? 'hidden min-[360px]:inline-flex' : 'inline-flex'}`}
                >
                  <span className="press flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-900/[0.05] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-white/[0.06] dark:hover:text-slate-200">
                    {ICONS.github(false)}
                  </span>
                </Link>
                <Link href="/about/" aria-label="About Azure Hub" className="group inline-flex">
                  <span className="press flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-900/[0.05] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-white/[0.06] dark:hover:text-slate-200">
                    {ICONS.help(false)}
                  </span>
                </Link>
                <ThemeToggle isDarkMode={isDarkMode} onToggle={() => setIsDarkMode((prev) => !prev)} />
              </div>
            </div>

            <main className="flex-1 overflow-auto px-4 py-6 md:px-8 md:py-8">
              <div className="mx-auto w-full max-w-6xl space-y-6">{children}</div>
            </main>
          </div>
        </div>
      </div>

      {tour && <PageTour tour={tour} open={isTourOpen} onClose={closeTour} />}
    </>
  );
}
