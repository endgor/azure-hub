// Installs only the packages the "Update Azure Data" workflow uses, at the versions in
// package-lock.json. A full `npm ci` peaks at about 1.5 GB of memory, which got it killed on
// the self-hosted runner. Add a package here when a script that workflow runs starts using it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PACKAGES = [
  // Runs the scripts
  '@types/node', 'ts-node', 'tsconfig-paths', 'typescript',
  // updateRbacData, updateVmSpecs
  '@azure/identity',
  // generateSiteData
  'gray-matter', 'rehype-autolink-headings', 'rehype-external-links', 'rehype-prism-plus', 'rehype-raw',
  'rehype-sanitize', 'rehype-slug', 'rehype-stringify', 'remark-gfm', 'remark-parse', 'remark-rehype', 'unified'
];

const root = process.cwd();
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const available = { ...manifest.dependencies, ...manifest.devDependencies };

const missing = PACKAGES.filter((name) => !available[name]);
if (missing.length > 0) {
  throw new Error(`Not in package.json: ${missing.join(', ')}`);
}

const workDir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'data-deps-'));
const npm = (...args) => execFileSync('npm', [...args, '--no-audit', '--no-fund'], { cwd: workDir, stdio: 'inherit' });

try {
  fs.writeFileSync(
    path.join(workDir, 'package.json'),
    JSON.stringify({
      name: manifest.name,
      version: manifest.version,
      private: true,
      dependencies: Object.fromEntries(PACKAGES.map((name) => [name, available[name]])),
      overrides: manifest.overrides
    })
  );
  fs.copyFileSync(path.join(root, 'package-lock.json'), path.join(workDir, 'package-lock.json'));

  // Prunes the copied lockfile to the packages above and keeps their locked versions.
  npm('install', '--package-lock-only', '--ignore-scripts');
  npm('ci');

  fs.rmSync(path.join(root, 'node_modules'), { recursive: true, force: true });
  // mv rather than fs.rename, which fails when the temp folder is on another filesystem.
  execFileSync('mv', [path.join(workDir, 'node_modules'), path.join(root, 'node_modules')]);
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
