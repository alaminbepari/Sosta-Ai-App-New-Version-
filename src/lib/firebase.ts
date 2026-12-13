import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  classifyFirestoreConfigProbeStatus,
  isBrowserOffline,
  isFirestoreOfflineError,
  type FirestoreConfigProbeResult,
} from './firestoreErrorUtils';

// Suppress noisy internal SDK offline-mode timeout warnings on slow mobile/iframe networks.
// Real permission, schema, and configuration errors are explicitly surfaced via handleFirestoreError
// and testConnection's config probe.
setLogLevel('silent');

const app = initializeApp(firebaseConfig);

function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function initFirestoreClient(): Firestore {
  // Auto-detect buffering proxies/mobile carrier NAT while keeping fast WebChannel streaming
  // on healthy networks, with a responsive 5s long-polling timeout (well below the 10s threshold).
  const transportSettings = {
    experimentalAutoDetectLongPolling: true,
    experimentalLongPollingOptions: { timeoutSeconds: 5 },
  };
  const useMemoryOnly = isEmbeddedIframe();
  if (!useMemoryOnly) {
    try {
      return initializeFirestore(
        app,
        {
          ...transportSettings,
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      // Fall through to memoryLocalCache below
    }
  }
  try {
    return initializeFirestore(
      app,
      {
        ...transportSettings,
        localCache: memoryLocalCache(),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = initFirestoreClient();
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function probeFirestoreRestEndpoint(): Promise<FirestoreConfigProbeResult> {
  if (typeof fetch !== 'function' || isBrowserOffline()) {
    return 'transient';
  }
  const projectId = firebaseConfig.projectId?.trim();
  const databaseId = firebaseConfig.firestoreDatabaseId?.trim() || '(default)';
  const apiKey = firebaseConfig.apiKey?.trim();
  if (!projectId || !apiKey || projectId === 'remixed-project-id') {
    return 'invalid-config';
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 5000) : null;
  try {
    const docBase = `projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
    const url = `https://firestore.googleapis.com/v1/${docBase}:batchGet?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documents: [`projects/${projectId}/databases/${databaseId}/documents/appConfig/settings`],
      }),
      signal: controller?.signal,
    });
    const bodyText = res.status === 404 ? await res.text().catch(() => '') : '';
    return classifyFirestoreConfigProbeStatus(res.status, bodyText);
  } catch {
    return 'transient';
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

let connectionVerified = false;
let connectionCheckInFlight = false;

async function testConnection() {
  if (connectionVerified || connectionCheckInFlight || isBrowserOffline() || isDocumentHidden()) {
    return;
  }
  connectionCheckInFlight = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    connectionVerified = true;
  } catch (error) {
    if (!isFirestoreOfflineError(error)) {
      // Reaching Firestore and receiving permission-denied confirms live connectivity.
      connectionVerified = true;
      return;
    }

    // Distinguish an actual Firebase project/database misconfiguration from a
    // transient mobile/iframe WebChannel hiccup via a fast HTTPS REST probe.
    const probeResult = await probeFirestoreRestEndpoint();
    if (probeResult === 'invalid-config') {
      console.error('Please check your Firebase configuration.');
      return;
    }

    if (probeResult === 'valid' && !isBrowserOffline() && !isDocumentHidden()) {
      // Config is valid and backend is reachable; recycle the Firestore network
      // connection cleanly so any stalled WebChannel stream recovers automatically.
      try {
        await disableNetwork(db);
        await enableNetwork(db);
        await getDocFromServer(doc(db, 'test', 'connection'));
        connectionVerified = true;
      } catch (retryError) {
        if (!isFirestoreOfflineError(retryError)) {
          connectionVerified = true;
        }
      }
    }
  } finally {
    connectionCheckInFlight = false;
  }
}

if (typeof window !== 'undefined') {
  if (isBrowserOffline()) {
    void disableNetwork(db).catch(() => {});
  }
  window.addEventListener('offline', () => {
    void disableNetwork(db).catch(() => {});
  });
  window.addEventListener('online', () => {
    void enableNetwork(db)
      .then(() => testConnection())
      .catch(() => {});
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !connectionVerified && !isBrowserOffline()) {
        void enableNetwork(db)
          .then(() => testConnection())
          .catch(() => {});
      }
    });
  }
}

void testConnection();
