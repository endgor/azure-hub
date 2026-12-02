import Head from 'next/head';
import { useEffect, useState } from 'react';

/**
 * Redirect URI for Microsoft sign-in popups (network simulator "Import from
 * Azure"). It hands the response back to the window that opened it and closes.
 */
export default function AuthRedirect() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    import('@azure/msal-browser/redirect-bridge')
      .then(({ broadcastResponseToMainFrame }) => broadcastResponseToMainFrame())
      .catch(() => setFailed(true));
  }, []);
  return (
    <>
      <Head>
        <title>Signing in… | Azure Hub</title>
        <meta name="robots" content="noindex" />
      </Head>
      <main className="flex min-h-screen items-center justify-center bg-white p-6 text-center text-sm text-slate-500">
        {failed ? 'Sign-in could not be completed. Close this window and try again.' : 'Completing sign-in…'}
      </main>
    </>
  );
}
