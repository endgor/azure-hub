import type { AccountInfo, IPublicClientApplication } from '@azure/msal-browser';

/**
 * Sign-in for "Import from Azure". Delegated, browser-only: the user signs in
 * with their own account and the browser calls Azure Resource Manager with
 * their token, so they see exactly what their RBAC allows. Nothing goes
 * through our servers. MSAL is loaded on demand to keep it out of the main
 * bundle.
 */

export const ARM_SCOPE = 'https://management.azure.com/user_impersonation';

export const AZURE_IMPORT_CLIENT_ID = process.env.NEXT_PUBLIC_NETSIM_ENTRA_CLIENT_ID ?? '';

export const isAzureImportConfigured = () => AZURE_IMPORT_CLIENT_ID.length > 0;

/**
 * A static page that runs only the MSAL redirect bridge (public/auth/redirect/).
 * Cloudflare serves the directory URL; `next dev` only serves the file itself.
 */
export const redirectUri = () =>
  `${window.location.origin}/auth/redirect/${process.env.NODE_ENV === 'development' ? 'index.html' : ''}`;

let client: Promise<IPublicClientApplication> | null = null;

function getClient(): Promise<IPublicClientApplication> {
  if (!client) {
    client = import('@azure/msal-browser').then(async ({ createStandardPublicClientApplication }) => {
      const app = await createStandardPublicClientApplication({
        auth: {
          clientId: AZURE_IMPORT_CLIENT_ID,
          authority: 'https://login.microsoftonline.com/organizations',
          redirectUri: redirectUri(),
        },
        // Tokens live only as long as the tab.
        cache: { cacheLocation: 'sessionStorage' },
      });
      return app;
    });
    client.catch(() => {
      client = null;
    });
  }
  return client;
}

export interface Session {
  account: AccountInfo;
}

export async function signIn(): Promise<Session> {
  const app = await getClient();
  const result = await app.loginPopup({ scopes: [ARM_SCOPE], prompt: 'select_account' });
  app.setActiveAccount(result.account);
  return { account: result.account };
}

export async function signOut(): Promise<void> {
  const app = await getClient();
  const account = app.getActiveAccount();
  // Clear the local session only: signing the user out of Microsoft everywhere would be surprising.
  if (account) await app.clearCache({ account });
}

/** Access token for ARM in `tenantId` (the home tenant when omitted). Falls back to a popup when consent or MFA is needed. */
export async function getArmToken(tenantId?: string): Promise<string> {
  const app = await getClient();
  const account = app.getActiveAccount();
  if (!account) throw new Error('Not signed in.');
  const request = {
    scopes: [ARM_SCOPE],
    account,
    authority: `https://login.microsoftonline.com/${tenantId ?? account.tenantId}`,
  };
  try {
    return (await app.acquireTokenSilent(request)).accessToken;
  } catch {
    return (await app.acquireTokenPopup(request)).accessToken;
  }
}

/** Human-readable message for MSAL and fetch errors. */
export function describeAuthError(error: unknown): string {
  const e = error as { errorCode?: string; message?: string };
  if (e?.errorCode === 'user_cancelled' || e?.errorCode === 'popup_window_error') {
    return e.errorCode === 'popup_window_error' ? 'The sign-in window was blocked. Allow pop-ups for this site and try again.' : 'Sign-in was cancelled.';
  }
  const message = e?.message ?? String(error);
  if (/AADSTS65001|consent/i.test(message)) {
    return 'Your organisation needs to approve Azure Hub before you can sign in. Ask an admin to grant consent, or use Import JSON instead.';
  }
  if (/AADSTS50020|AADSTS90072/i.test(message)) return 'That account cannot sign in to the selected tenant.';
  return message.split('\n')[0];
}
