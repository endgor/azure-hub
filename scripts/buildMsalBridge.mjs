/**
 * Bundles the MSAL redirect bridge into public/auth/redirect/bridge.js, the only
 * script on the sign-in popup's redirect page. Runs before `next dev` and `next build`
 * so it always matches the installed @azure/msal-browser.
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

await build({
  stdin: {
    contents: `import { broadcastResponseToMainFrame } from '@azure/msal-browser/redirect-bridge';
broadcastResponseToMainFrame().catch(() => {
  document.getElementById('status').textContent = 'Sign-in could not be completed. Close this window and try again.';
});`,
    resolveDir: root,
    loader: 'js',
  },
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2020',
  outfile: `${root}/public/auth/redirect/bridge.js`,
  logLevel: 'warning',
});
