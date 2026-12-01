// Generate sitemap.xml for static export
const fs = require('fs');
const path = require('path');
const matter = require('gray-matter');

const BASE_URL = 'https://azurehub.org';
const OUTPUT_DIR = path.join(process.cwd(), 'public');
const PUBLIC_DATA_DIR = path.join(process.cwd(), 'public', 'data');
const GUIDES_DIR = path.join(process.cwd(), 'content', 'guides');

/**
 * Gets all guide pages from the content/guides directory
 * @returns {Array<{category: string, slug: string, lastmod: string}>} Array of guide entries
 */
function getGuidePages() {
  const guides = [];

  if (!fs.existsSync(GUIDES_DIR)) {
    return guides;
  }

  const categories = fs.readdirSync(GUIDES_DIR).filter(item => {
    const fullPath = path.join(GUIDES_DIR, item);
    return fs.statSync(fullPath).isDirectory();
  });

  for (const category of categories) {
    const categoryPath = path.join(GUIDES_DIR, category);
    const files = fs.readdirSync(categoryPath).filter(f => f.endsWith('.md'));

    for (const file of files) {
      const filePath = path.join(categoryPath, file);
      const content = fs.readFileSync(filePath, 'utf8');
      const { data } = matter(content);
      if (data.draft === true) {
        continue;
      }
      const slug = file.replace(/\.md$/, '');

      // Use the guide's date as lastmod, or fall back to file mtime
      let lastmod;
      if (data.date) {
        lastmod = new Date(data.date).toISOString();
      } else {
        const stats = fs.statSync(filePath);
        lastmod = stats.mtime.toISOString();
      }

      guides.push({ category, slug, lastmod });
    }
  }

  return guides;
}

/**
 * Gets the base (non-regional) service tag IDs, which are the indexable reference pages.
 * Regional variants (IDs containing a dot, e.g. "Storage.WestEurope") are noindexed and
 * therefore excluded from the sitemap.
 * @returns {string[]} Sorted, de-duplicated base service tag IDs
 */
function getBaseServiceTags() {
  try {
    const indexPath = path.join(PUBLIC_DATA_DIR, 'service-tags-index.json');
    const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    const baseTags = new Set();
    for (const entry of index) {
      if (entry && typeof entry.id === 'string' && !entry.id.includes('.')) {
        baseTags.add(entry.id);
      }
    }
    return Array.from(baseTags).sort();
  } catch {
    console.warn('Warning: Could not read service-tags-index.json, skipping service tag URLs');
    return [];
  }
}

/**
 * Gets every VM SKU that has a generated detail page. The catalogue deliberately keeps
 * sizes Azure lists but does not price, and getStaticPaths skips those, so a SKU only
 * earns a URL once some region publishes a price for it.
 * @returns {string[]} Sorted ARM SKU names
 */
function getVmPricingSkus() {
  const dataDir = path.join(PUBLIC_DATA_DIR, 'vm-pricing');

  try {
    const catalog = JSON.parse(fs.readFileSync(path.join(dataDir, 'skus.json'), 'utf8'));
    const index = JSON.parse(fs.readFileSync(path.join(dataDir, 'index.json'), 'utf8'));
    const priced = new Set();

    for (const region of index.regions) {
      const file = path.join(dataDir, 'prices', `${region.name}.json`);
      if (!fs.existsSync(file)) continue;

      for (const sku of Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).prices)) {
        priced.add(sku);
      }
    }

    return catalog.skus
      .map(entry => entry.sku)
      .filter(sku => priced.has(sku))
      .sort();
  } catch {
    console.warn('Warning: Could not read VM pricing data, skipping VM size URLs');
    return [];
  }
}

/**
 * Loads per-page lastmod dates maintained by scripts/trackContentChanges.ts. Without it every
 * SKU and service tag URL falls back to the daily data refresh date.
 * @returns {{vmSkus: Record<string, {lastmod: string}>, serviceTags: Record<string, {lastmod: string}>}}
 */
function getContentChanges() {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA_DIR, 'content-changes.json'), 'utf8'));
    return { vmSkus: manifest.vmSkus || {}, serviceTags: manifest.serviceTags || {} };
  } catch {
    console.warn('Warning: Could not read content-changes.json, using data refresh date for detail page lastmod');
    return { vmSkus: {}, serviceTags: {} };
  }
}

/**
 * Escapes XML special characters to prevent XML injection
 * @param {string} unsafe - String that may contain XML special characters
 * @returns {string} XML-safe string
 */
function escapeXml(unsafe) {
  if (typeof unsafe !== 'string') return '';
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateSitemap() {
  console.log('Generating sitemap.xml...');

  const currentDate = new Date().toISOString();

  // Load file-metadata.json for accurate lastmod dates
  let dataLastUpdated = currentDate;
  try {
    const metadataPath = path.join(PUBLIC_DATA_DIR, 'file-metadata.json');
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    if (Array.isArray(metadata) && metadata.length > 0 && metadata[0].lastRetrieved) {
      dataLastUpdated = new Date(metadata[0].lastRetrieved).toISOString();
    }
  } catch {
    console.warn('Warning: Could not read file-metadata.json, using current date for lastmod');
  }

  // Get all guide pages
  const guidePages = getGuidePages();
  console.log(`Found ${guidePages.length} guide pages`);

  // Get base service tag pages (indexable reference pages)
  const baseServiceTags = getBaseServiceTags();
  const vmPricingSkus = getVmPricingSkus();
  const contentChanges = getContentChanges();
  const lastmodFor = entry => (entry && entry.lastmod ? new Date(entry.lastmod).toISOString() : dataLastUpdated);
  console.log(`Found ${baseServiceTags.length} base service tag pages`);
  console.log(`Found ${vmPricingSkus.length} VM size pricing pages`);

  // Generate sitemap XML
  try {
    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <!-- Static Pages -->
  <url>
    <loc>${BASE_URL}/</loc>
    <lastmod>${dataLastUpdated}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${BASE_URL}/about/</loc>
    <lastmod>${currentDate}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <!-- Tool Pages -->
  <url>
    <loc>${BASE_URL}/tools/ip-lookup/</loc>
    <lastmod>${dataLastUpdated}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/tools/service-tags/</loc>
    <lastmod>${dataLastUpdated}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/tools/tenant-lookup/</loc>
    <lastmod>${currentDate}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/tools/subnet-calculator/</loc>
    <lastmod>${currentDate}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/tools/network-simulator/</loc>
    <lastmod>${currentDate}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/tools/azure-rbac-calculator/</loc>
    <lastmod>${dataLastUpdated}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.95</priority>
  </url>
  <url>
    <loc>${BASE_URL}/tools/entraid-roles-calculator/</loc>
    <lastmod>${dataLastUpdated}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.95</priority>
  </url>
  <url>
    <loc>${BASE_URL}/tools/private-dns-zones/</loc>
    <lastmod>${dataLastUpdated}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/tools/vm-pricing/</loc>
    <lastmod>${dataLastUpdated}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/tools/ip-changes/</loc>
    <lastmod>${dataLastUpdated}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <!-- Guides Section -->
  <url>
    <loc>${BASE_URL}/guides/</loc>
    <lastmod>${currentDate}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
${guidePages.map(guide => `  <url>
    <loc>${escapeXml(`${BASE_URL}/guides/${encodeURIComponent(guide.category)}/${encodeURIComponent(guide.slug)}/`)}</loc>
    <lastmod>${guide.lastmod}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>`).join('\n')}
  <!-- VM Size Pricing Pages -->
${vmPricingSkus.map(sku => `  <url>
    <loc>${escapeXml(`${BASE_URL}/tools/vm-pricing/${encodeURIComponent(sku)}/`)}</loc>
    <lastmod>${lastmodFor(contentChanges.vmSkus[sku])}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>`).join('\n')}
  <!-- Service Tag Reference Pages (base tags only) -->
${baseServiceTags.map(tag => `  <url>
    <loc>${escapeXml(`${BASE_URL}/tools/service-tags/${encodeURIComponent(tag)}/`)}</loc>
    <lastmod>${lastmodFor(contentChanges.serviceTags[tag])}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>`).join('\n')}

</urlset>`;

    // Write sitemap to output directory
    if (!fs.existsSync(OUTPUT_DIR)) {
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    }

    const sitemapPath = path.join(OUTPUT_DIR, 'sitemap.xml');
    fs.writeFileSync(sitemapPath, sitemap);

    console.log(`✓ Sitemap generated successfully at ${sitemapPath}`);
    const totalUrls = (sitemap.match(/<loc>/g) || []).length;
    const corePages = totalUrls - guidePages.length - vmPricingSkus.length - baseServiceTags.length;
    console.log(`  Total URLs: ${totalUrls} (${corePages} core pages + ${guidePages.length} guides + ${vmPricingSkus.length} VM sizes + ${baseServiceTags.length} service tags)`);

  } catch (error) {
    console.error('Error generating sitemap:', error);
    process.exit(1);
  }
}

// Run if called directly
if (require.main === module) {
  generateSitemap();
}

module.exports = { generateSitemap };
