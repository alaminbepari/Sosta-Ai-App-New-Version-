import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AutomatedGatewayConfig,
  ChatMessage,
  Conversation,
  ImageAspectRatio,
  ImageResolution,
  ManualAccountType,
  ManualPaymentConfig,
  ProjectRecord,
  WorkspaceMode,
} from '../../shared/types';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  isBrowserOffline,
  isFirestoreOfflineError,
  normalizeUsageLogMode,
  shouldReportFirestoreError,
} from './firestoreErrorUtils';

const verifiedUserProfileUids = new Set<string>();
const inflightUserProfilePromises = new Map<string, Promise<boolean>>();
const syncedMessageKeys = new Set<string>();

const pendingOnlineRetries = new Map<string, () => Promise<void>>();
let onlineRetryListenerBound = false;

export function clearFirestoreSyncQueue(): void {
  pendingOnlineRetries.clear();
  verifiedUserProfileUids.clear();
  inflightUserProfilePromises.clear();
  syncedMessageKeys.clear();
}

function scheduleRetryWhenOnline(key: string, task: () => Promise<void>): void {
  if (typeof window === 'undefined') return;
  pendingOnlineRetries.set(key, task);
  if (!onlineRetryListenerBound) {
    onlineRetryListenerBound = true;
    window.addEventListener('online', () => {
      const entries = Array.from(pendingOnlineRetries.entries());
      pendingOnlineRetries.clear();
      for (const [, fn] of entries) {
        void fn().catch(() => {});
      }
    });
  }
}

function reportFirestoreFailure(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  if (!shouldReportFirestoreError(error)) {
    return;
  }
  handleFirestoreError(error, operationType, path);
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const VALID_MODES = new Set<WorkspaceMode>(['chat', 'writing', 'coding', 'file']);
const VALID_RATIOS = new Set<ImageAspectRatio>([
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '4:1',
  '1:4',
  '8:1',
  '1:8',
]);
const VALID_SIZES = new Set<ImageResolution>(['1K', '2K', '4K']);

function sanitizeId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  if (cleaned.length >= 1 && VALID_ID_REGEX.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}-${Date.now()}`;
}

function clampString(raw: string | null | undefined, maxLen: number, fallback = ''): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback.slice(0, maxLen);
  return trimmed.slice(0, maxLen);
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.length > 0) {
    return val;
  }
  return new Date().toISOString();
}

export async function ensureFirestoreUserProfile(
  firebaseUser: FirebaseUser,
  options?: {
    defaultModelId?: string;
    theme?: 'light' | 'dark';
  }
): Promise<void> {
  if (!firebaseUser.uid || !firebaseUser.email || !firebaseUser.emailVerified) {
    return;
  }
  const uid = sanitizeId(firebaseUser.uid, 'usr');
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const displayName = clampString(
    firebaseUser.displayName || firebaseUser.email.split('@')[0],
    100,
    'SostaAI User'
  );
  const email = clampString(firebaseUser.email.toLowerCase(), 254, 'user@sostaai.com');
  const photoURL = clampString(firebaseUser.photoURL, 1024, '');
  const defaultModelId = sanitizeId(options?.defaultModelId || 'mdl-or-gpt6-luna', 'mdl').slice(0, 100);
  const theme: 'light' | 'dark' = options?.theme === 'dark' ? 'dark' : 'light';

  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(path, () => ensureFirestoreUserProfile(firebaseUser, options));
    return;
  }

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        email,
        displayName,
        ...(photoURL ? { photoURL } : {}),
        defaultModelId,
        theme,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email,
        displayName,
        ...(photoURL ? { photoURL } : {}),
        defaultModelId,
        theme,
        updatedAt: serverTimestamp(),
      });
    }
    pendingOnlineRetries.delete(path);
    verifiedUserProfileUids.add(uid);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(path, () => ensureFirestoreUserProfile(firebaseUser, options));
      return;
    }
    reportFirestoreFailure(error, OperationType.WRITE, path);
  }
}

async function ensureActiveUserDocExists(safeUid: string): Promise<boolean> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    return false;
  }
  if (sanitizeId(currentUser.uid, 'usr') !== safeUid) {
    return false;
  }
  if (verifiedUserProfileUids.has(safeUid)) {
    return true;
  }
  const existing = inflightUserProfilePromises.get(safeUid);
  if (existing) {
    return existing;
  }
  const task = (async () => {
    try {
      await ensureFirestoreUserProfile(currentUser);
      return verifiedUserProfileUids.has(safeUid);
    } catch {
      return false;
    } finally {
      inflightUserProfilePromises.delete(safeUid);
    }
  })();
  inflightUserProfilePromises.set(safeUid, task);
  return task;
}

export async function upsertFirestoreProject(
  uid: string,
  project: { id: string; name: string }
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(project.id, 'proj');
  const path = `users/${safeUid}/projects/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'projects', safeId);
  const name = clampString(project.name, 80, 'Untitled Project');

  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(path, () => upsertFirestoreProject(uid, project));
    return;
  }

  const hasUserDoc = await ensureActiveUserDocExists(safeUid);
  if (!hasUserDoc) {
    scheduleRetryWhenOnline(path, () => upsertFirestoreProject(uid, project));
    return;
  }

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: safeId,
        userId: safeUid,
        name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name,
        updatedAt: serverTimestamp(),
      });
    }
    pendingOnlineRetries.delete(path);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(path, () => upsertFirestoreProject(uid, project));
      return;
    }
    reportFirestoreFailure(error, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreProject(uid: string, projectId: string): Promise<boolean> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(projectId, 'proj');
  const path = `users/${safeUid}/projects/${safeId}`;
  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(`delete:${path}`, async () => {
      await deleteFirestoreProject(uid, projectId);
    });
    return true;
  }
  const hasUserDoc = await ensureActiveUserDocExists(safeUid);
  if (!hasUserDoc) {
    return false;
  }
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'projects', safeId));
    pendingOnlineRetries.delete(`delete:${path}`);
    return true;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(`delete:${path}`, async () => {
        await deleteFirestoreProject(uid, projectId);
      });
      return true;
    }
    reportFirestoreFailure(error, OperationType.DELETE, path);
    return false;
  }
}

export function subscribeFirestoreProjects(
  uid: string,
  onProjects: (projects: ProjectRecord[]) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'usr');
  const path = `users/${safeUid}/projects`;
  const q = query(
    collection(db, 'users', safeUid, 'projects'),
    where('userId', '==', safeUid),
    limit(50)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ProjectRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            userId: String(data.userId || safeUid),
            name: String(data.name || 'Untitled Project'),
            conversationCount: 0,
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onProjects(items);
    },
    (error) => {
      reportFirestoreFailure(error, OperationType.LIST, path);
    }
  );
}

export async function upsertFirestoreConversation(
  uid: string,
  conv: {
    id: string;
    projectId?: string | null;
    title: string;
    mode: WorkspaceMode;
    modelId: string;
    isSaved?: boolean;
    isPinned?: boolean;
  }
): Promise<boolean> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(conv.id, 'conv');
  const path = `users/${safeUid}/conversations/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'conversations', safeId);

  const safeProjectId = conv.projectId ? sanitizeId(conv.projectId, 'proj') : '';
  const safeTitle = clampString(conv.title, 200, 'New Conversation');
  const safeMode: WorkspaceMode = VALID_MODES.has(conv.mode) ? conv.mode : 'chat';
  const safeModelId = sanitizeId(conv.modelId || 'mdl-or-gpt6-luna', 'mdl').slice(0, 100);

  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(path, async () => {
      await upsertFirestoreConversation(uid, conv);
    });
    return false;
  }

  const hasUserDoc = await ensureActiveUserDocExists(safeUid);
  if (!hasUserDoc) {
    scheduleRetryWhenOnline(path, async () => {
      await upsertFirestoreConversation(uid, conv);
    });
    return false;
  }

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: safeId,
        userId: safeUid,
        projectId: safeProjectId,
        title: safeTitle,
        mode: safeMode,
        modelId: safeModelId,
        isSaved: Boolean(conv.isSaved),
        isPinned: Boolean(conv.isPinned),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        projectId: safeProjectId,
        title: safeTitle,
        modelId: safeModelId,
        isSaved: Boolean(conv.isSaved),
        isPinned: Boolean(conv.isPinned),
        updatedAt: serverTimestamp(),
      });
    }
    pendingOnlineRetries.delete(path);
    return true;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(path, async () => {
        await upsertFirestoreConversation(uid, conv);
      });
      return false;
    }
    reportFirestoreFailure(error, OperationType.WRITE, path);
    return false;
  }
}

export async function deleteFirestoreConversation(
  uid: string,
  conversationId: string
): Promise<boolean> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(conversationId, 'conv');
  const path = `users/${safeUid}/conversations/${safeId}`;
  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(`delete:${path}`, async () => {
      await deleteFirestoreConversation(uid, conversationId);
    });
    return true;
  }
  const hasUserDoc = await ensureActiveUserDocExists(safeUid);
  if (!hasUserDoc) {
    return false;
  }
  try {
    // Best-effort cleanup of subcollection messages before removing the parent conversation doc
    try {
      const msgQuery = query(
        collection(db, 'users', safeUid, 'conversations', safeId, 'messages'),
        where('userId', '==', safeUid),
        where('conversationId', '==', safeId),
        limit(200)
      );
      const msgSnap = await getDocs(msgQuery);
      if (!msgSnap.empty) {
        await Promise.allSettled(msgSnap.docs.map((mDoc) => deleteDoc(mDoc.ref)));
      }
    } catch {
      // Parent delete still proceeds even if no messages exist or subcollection read is skipped
    }

    await deleteDoc(doc(db, 'users', safeUid, 'conversations', safeId));
    pendingOnlineRetries.delete(`delete:${path}`);
    return true;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(`delete:${path}`, async () => {
        await deleteFirestoreConversation(uid, conversationId);
      });
      return true;
    }
    reportFirestoreFailure(error, OperationType.DELETE, path);
    return false;
  }
}

export function subscribeFirestoreConversations(
  uid: string,
  onConversations: (conversations: Conversation[]) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'usr');
  const path = `users/${safeUid}/conversations`;
  const q = query(
    collection(db, 'users', safeUid, 'conversations'),
    where('userId', '==', safeUid),
    limit(60)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Conversation[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            userId: String(data.userId || safeUid),
            projectId: data.projectId ? String(data.projectId) : null,
            title: String(data.title || 'New Conversation'),
            mode: (VALID_MODES.has(data.mode) ? data.mode : 'chat') as WorkspaceMode,
            modelId: String(data.modelId || 'mdl-or-gpt6-luna'),
            isSaved: Boolean(data.isSaved),
            isPinned: Boolean(data.isPinned),
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => {
          if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
          return b.updatedAt.localeCompare(a.updatedAt);
        });
      onConversations(items);
    },
    (error) => {
      reportFirestoreFailure(error, OperationType.LIST, path);
    }
  );
}

export async function saveFirestoreMessages(
  uid: string,
  conversation: Conversation,
  messages: ChatMessage[]
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeConvId = sanitizeId(conversation.id, 'conv');

  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(`users/${safeUid}/conversations/${safeConvId}/messages`, () =>
      saveFirestoreMessages(uid, conversation, messages)
    );
    return;
  }

  const convReady = await upsertFirestoreConversation(safeUid, conversation);
  if (!convReady) {
    scheduleRetryWhenOnline(`users/${safeUid}/conversations/${safeConvId}/messages`, () =>
      saveFirestoreMessages(uid, conversation, messages)
    );
    return;
  }

  for (const msg of messages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const safeMsgId = sanitizeId(msg.id, 'msg');
    const path = `users/${safeUid}/conversations/${safeConvId}/messages/${safeMsgId}`;
    if (syncedMessageKeys.has(path)) continue;
    const ref = doc(db, 'users', safeUid, 'conversations', safeConvId, 'messages', safeMsgId);
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        syncedMessageKeys.add(path);
        continue;
      }
      await setDoc(ref, {
        id: safeMsgId,
        conversationId: safeConvId,
        userId: safeUid,
        role: msg.role,
        content: clampString(msg.content, 100000, ' '),
        modelId: clampString(msg.modelId, 100, ''),
        inputTokens: Math.max(0, Math.min(2000000, Number(msg.inputTokens) || 0)),
        outputTokens: Math.max(0, Math.min(2000000, Number(msg.outputTokens) || 0)),
        creditsCharged: Math.max(0, Math.min(1000000, Number(msg.creditsCharged) || 0)),
        createdAt: serverTimestamp(),
      });
      syncedMessageKeys.add(path);
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        scheduleRetryWhenOnline(`users/${safeUid}/conversations/${safeConvId}/messages`, () =>
          saveFirestoreMessages(uid, conversation, messages)
        );
        return;
      }
      reportFirestoreFailure(error, OperationType.CREATE, path);
    }
  }
}

export function subscribeFirestoreMessages(
  uid: string,
  conversationId: string,
  onMessages: (messages: ChatMessage[]) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'usr');
  const safeConvId = sanitizeId(conversationId, 'conv');
  const path = `users/${safeUid}/conversations/${safeConvId}/messages`;
  const q = query(
    collection(db, 'users', safeUid, 'conversations', safeConvId, 'messages'),
    where('userId', '==', safeUid),
    where('conversationId', '==', safeConvId),
    limit(100)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ChatMessage[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const msgId = String(data.id || d.id);
          syncedMessageKeys.add(`users/${safeUid}/conversations/${safeConvId}/messages/${msgId}`);
          return {
            id: msgId,
            conversationId: safeConvId,
            role: (data.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
            content: String(data.content || ''),
            modelId: data.modelId ? String(data.modelId) : null,
            attachments: [],
            inputTokens: Number(data.inputTokens) || 0,
            outputTokens: Number(data.outputTokens) || 0,
            creditsCharged: Number(data.creditsCharged) || 0,
            createdAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      onMessages(items);
    },
    (error) => {
      reportFirestoreFailure(error, OperationType.LIST, path);
    }
  );
}

export async function saveFirestoreImageRecord(
  uid: string,
  record: {
    id: string;
    prompt: string;
    revisedPrompt?: string;
    modelId: string;
    aspectRatio: ImageAspectRatio;
    imageSize?: ImageResolution;
    creditsUsed: number;
  }
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(record.id, 'img');
  const path = `users/${safeUid}/imageHistory/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'imageHistory', safeId);

  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(path, () => saveFirestoreImageRecord(uid, record));
    return;
  }

  const hasUserDoc = await ensureActiveUserDocExists(safeUid);
  if (!hasUserDoc) {
    scheduleRetryWhenOnline(path, () => saveFirestoreImageRecord(uid, record));
    return;
  }

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      pendingOnlineRetries.delete(path);
      return;
    }
    await setDoc(ref, {
      id: safeId,
      userId: safeUid,
      prompt: clampString(record.prompt, 4000, 'Image prompt'),
      revisedPrompt: clampString(record.revisedPrompt, 4000, ''),
      modelId: sanitizeId(record.modelId, 'mdl').slice(0, 100),
      aspectRatio: VALID_RATIOS.has(record.aspectRatio) ? record.aspectRatio : '1:1',
      imageSize: record.imageSize && VALID_SIZES.has(record.imageSize) ? record.imageSize : '1K',
      creditsUsed: Math.max(0, Math.min(100000, Number(record.creditsUsed) || 0)),
      createdAt: serverTimestamp(),
    });
    pendingOnlineRetries.delete(path);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(path, () => saveFirestoreImageRecord(uid, record));
      return;
    }
    reportFirestoreFailure(error, OperationType.CREATE, path);
  }
}

export async function deleteFirestoreImageRecord(uid: string, itemId: string): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(itemId, 'img');
  const path = `users/${safeUid}/imageHistory/${safeId}`;
  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(`delete:${path}`, () => deleteFirestoreImageRecord(uid, itemId));
    return;
  }
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'imageHistory', safeId));
    pendingOnlineRetries.delete(`delete:${path}`);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(`delete:${path}`, () => deleteFirestoreImageRecord(uid, itemId));
      return;
    }
    reportFirestoreFailure(error, OperationType.DELETE, path);
  }
}

const VALID_VIDEO_RATIOS = new Set(['16:9', '9:16']);
const VALID_VIDEO_DURATIONS = new Set(['5s', '8s', '10s', '15s']);
const VALID_VIDEO_RESOLUTIONS = new Set(['360p', '720p', '1080p']);

export async function saveFirestoreVideoRecord(
  uid: string,
  record: {
    id: string;
    prompt: string;
    modelId: string;
    aspectRatio: string;
    duration: string;
    resolution: string;
    interactionId?: string;
    creditsUsed: number;
  }
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(record.id, 'vid');
  const path = `users/${safeUid}/videoHistory/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'videoHistory', safeId);

  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(path, () => saveFirestoreVideoRecord(uid, record));
    return;
  }

  const hasUserDoc = await ensureActiveUserDocExists(safeUid);
  if (!hasUserDoc) {
    scheduleRetryWhenOnline(path, () => saveFirestoreVideoRecord(uid, record));
    return;
  }

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      pendingOnlineRetries.delete(path);
      return;
    }
    await setDoc(ref, {
      id: safeId,
      userId: safeUid,
      prompt: clampString(record.prompt, 4000, 'Video prompt'),
      modelId: sanitizeId(record.modelId, 'mdl').slice(0, 100),
      aspectRatio: VALID_VIDEO_RATIOS.has(record.aspectRatio) ? record.aspectRatio : '16:9',
      duration: VALID_VIDEO_DURATIONS.has(record.duration) ? record.duration : '5s',
      resolution: VALID_VIDEO_RESOLUTIONS.has(record.resolution) ? record.resolution : '720p',
      interactionId: clampString(record.interactionId, 200, ''),
      creditsUsed: Math.max(0, Math.min(100000, Number(record.creditsUsed) || 0)),
      createdAt: serverTimestamp(),
    });
    pendingOnlineRetries.delete(path);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(path, () => saveFirestoreVideoRecord(uid, record));
      return;
    }
    reportFirestoreFailure(error, OperationType.CREATE, path);
  }
}

export async function deleteFirestoreVideoRecord(uid: string, itemId: string): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(itemId, 'vid');
  const path = `users/${safeUid}/videoHistory/${safeId}`;
  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(`delete:${path}`, () => deleteFirestoreVideoRecord(uid, itemId));
    return;
  }
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'videoHistory', safeId));
    pendingOnlineRetries.delete(`delete:${path}`);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(`delete:${path}`, () => deleteFirestoreVideoRecord(uid, itemId));
      return;
    }
    reportFirestoreFailure(error, OperationType.DELETE, path);
  }
}

export async function saveFirestoreUsageLog(
  uid: string,
  entry: {
    id: string;
    modelId: string;
    mode: 'chat' | 'writing' | 'coding' | 'file' | 'image' | 'video';
    inputTokens: number;
    outputTokens: number;
    creditsCharged: number;
  }
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(entry.id, 'log');
  const path = `users/${safeUid}/usageLogs/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'usageLogs', safeId);

  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(path, () => saveFirestoreUsageLog(uid, entry));
    return;
  }

  const hasUserDoc = await ensureActiveUserDocExists(safeUid);
  if (!hasUserDoc) {
    scheduleRetryWhenOnline(path, () => saveFirestoreUsageLog(uid, entry));
    return;
  }

  try {
    // usageLogs is append-only (allow update: if false) — skip if already logged
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      pendingOnlineRetries.delete(path);
      return;
    }
    await setDoc(ref, {
      id: safeId,
      userId: safeUid,
      modelId: clampString(entry.modelId, 100, 'mdl-or-gpt6-luna'),
      mode: normalizeUsageLogMode(entry.mode),
      inputTokens: Math.max(0, Math.min(2000000, Number(entry.inputTokens) || 0)),
      outputTokens: Math.max(0, Math.min(2000000, Number(entry.outputTokens) || 0)),
      creditsCharged: Math.max(0, Math.min(1000000, Number(entry.creditsCharged) || 0)),
      createdAt: serverTimestamp(),
    });
    pendingOnlineRetries.delete(path);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(path, () => saveFirestoreUsageLog(uid, entry));
      return;
    }
    reportFirestoreFailure(error, OperationType.CREATE, path);
  }
}

export function subscribeAppSettings(
  onSettings: (branding: { siteName: string; tagline: string; supportEmail: string }) => void
): Unsubscribe {
  let cancelled = false;
  if (isBrowserOffline()) {
    return () => {
      cancelled = true;
    };
  }
  const ref = doc(db, 'appConfig', 'settings');
  void getDoc(ref)
    .then((snap) => {
      if (cancelled || !snap.exists()) return;
      const d = snap.data();
      if (typeof d.siteName === 'string' && d.siteName.trim()) {
        const normalizedSiteName =
          d.siteName.trim().toLowerCase() === 'zelora ai' ? 'SostaAI' : d.siteName.trim();
        onSettings({
          siteName: normalizedSiteName,
          tagline: typeof d.tagline === 'string' ? d.tagline : 'One Workspace. Multiple AI Models.',
          supportEmail: typeof d.supportEmail === 'string' ? d.supportEmail : 'support@sostaai.com',
        });
      }
    })
    .catch(() => {
      // Optional cloud branding override; local API catalog remains fallback
    });
  return () => {
    cancelled = true;
  };
}

export async function saveFirestoreAppConfig(config: {
  siteName: string;
  tagline: string;
  supportEmail: string;
  allowRegistration?: boolean;
  defaultFreeCredits?: number;
  modelCount?: number;
  planCount?: number;
  updatedBy?: string;
}): Promise<void> {
  const path = 'appConfig/settings';
  const ref = doc(db, 'appConfig', 'settings');
  try {
    await setDoc(
      ref,
      {
        siteName: clampString(config.siteName, 80, 'SostaAI'),
        tagline: clampString(config.tagline, 200, 'One Workspace. Multiple AI Models.'),
        supportEmail: clampString(config.supportEmail, 254, 'support@sostaai.com'),
        ...(typeof config.allowRegistration === 'boolean'
          ? { allowRegistration: config.allowRegistration }
          : {}),
        ...(typeof config.defaultFreeCredits === 'number'
          ? { defaultFreeCredits: Math.max(0, Math.min(1000000, config.defaultFreeCredits)) }
          : {}),
        ...(typeof config.modelCount === 'number'
          ? { modelCount: Math.max(0, Math.min(5000, config.modelCount)) }
          : {}),
        ...(typeof config.planCount === 'number'
          ? { planCount: Math.max(0, Math.min(100, config.planCount)) }
          : {}),
        ...(config.updatedBy ? { updatedBy: clampString(config.updatedBy, 254, '') } : {}),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    reportFirestoreFailure(error, OperationType.WRITE, path);
  }
}

function normalizeManualAccountType(raw: unknown): ManualAccountType {
  if (raw === 'merchant' || raw === 'agent') return raw;
  return 'personal';
}

export async function loadFirestorePaymentConfig(): Promise<{
  manualPayment: ManualPaymentConfig;
  automatedGateways?: AutomatedGatewayConfig;
} | null> {
  if (isBrowserOffline()) return null;
  const ref = doc(db, 'appConfig', 'payments');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const d = snap.data();
    const rawRate = Number(d.bdtRate);
    const bdtRate =
      Number.isFinite(rawRate) && rawRate >= 50 && rawRate <= 500 ? Math.round(rawRate) : 122;
    const manualPayment: ManualPaymentConfig = {
      enabled: d.enabled !== false,
      bkashEnabled: d.bkashEnabled !== false,
      bkashNumber: typeof d.bkashNumber === 'string' ? d.bkashNumber.trim().slice(0, 20) : '',
      bkashAccountType: normalizeManualAccountType(d.bkashAccountType),
      nagadEnabled: d.nagadEnabled !== false,
      nagadNumber: typeof d.nagadNumber === 'string' ? d.nagadNumber.trim().slice(0, 20) : '',
      nagadAccountType: normalizeManualAccountType(d.nagadAccountType),
      bdtRate,
      instructions:
        typeof d.instructions === 'string' && d.instructions.trim()
          ? d.instructions.trim().slice(0, 600)
          : 'Send the exact BDT amount using bKash or Nagad, then enter your sender mobile number and Transaction ID (TrxID) below. Your plan activates immediately once verified by the admin.',
    };
    const hasAuto =
      typeof d.stripeEnabled === 'boolean' ||
      typeof d.sslcommerzEnabled === 'boolean' ||
      typeof d.bkashTokenizedEnabled === 'boolean';
    return {
      manualPayment,
      ...(hasAuto
        ? {
            automatedGateways: {
              stripe: Boolean(d.stripeEnabled),
              sslcommerz: Boolean(d.sslcommerzEnabled),
              bkash: Boolean(d.bkashTokenizedEnabled),
            },
          }
        : {}),
    };
  } catch {
    return null;
  }
}

export async function saveFirestorePaymentConfig(params: {
  manualPayment: ManualPaymentConfig;
  automatedGateways?: AutomatedGatewayConfig;
  updatedBy?: string;
}): Promise<boolean> {
  if (isBrowserOffline()) return false;
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    return false;
  }
  const ref = doc(db, 'appConfig', 'payments');
  const m = params.manualPayment;
  const safeRate =
    Number.isFinite(m.bdtRate) && m.bdtRate >= 50 && m.bdtRate <= 500
      ? Math.round(m.bdtRate)
      : 122;
  try {
    await setDoc(ref, {
      enabled: Boolean(m.enabled),
      bkashEnabled: Boolean(m.bkashEnabled),
      bkashNumber: m.bkashNumber.trim().slice(0, 20),
      bkashAccountType: normalizeManualAccountType(m.bkashAccountType),
      nagadEnabled: Boolean(m.nagadEnabled),
      nagadNumber: m.nagadNumber.trim().slice(0, 20),
      nagadAccountType: normalizeManualAccountType(m.nagadAccountType),
      bdtRate: safeRate,
      instructions: m.instructions.trim().slice(0, 600),
      ...(params.automatedGateways
        ? {
            stripeEnabled: Boolean(params.automatedGateways.stripe),
            sslcommerzEnabled: Boolean(params.automatedGateways.sslcommerz),
            bkashTokenizedEnabled: Boolean(params.automatedGateways.bkash),
          }
        : {}),
      ...(params.updatedBy ? { updatedBy: clampString(params.updatedBy, 254, '') } : {}),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}
