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
  UserSkillRecord,
  WorkspaceMode,
} from '../../shared/types';
import {
  SKILL_DESCRIPTION_MAX_LEN,
  SKILL_INSTRUCTIONS_MAX_LEN,
  SKILL_NAME_MAX_LEN,
  normalizeSkillSourceType,
} from '../../shared/skillParser';
import type {
  AdminCloudSnapshot,
  CloudAdminAccountsPayload,
  CloudAdminSecurityPayload,
  CloudAdminUsagePayload,
  CloudCatalogPayload,
  CloudMcpServerBackupItem,
  CloudPlatformSettingsPayload,
  CloudRestorePayload,
  CloudUsageLogBackupItem,
  CloudUserBackupItem,
} from '../../shared/cloudBackup';
import { isOwnerAdminEmail } from '../../shared/billingLogic';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  isBrowserOffline,
  isFirestoreOfflineError,
  isFirestorePermissionError,
  normalizeUsageLogMode,
  shouldReportFirestoreError,
  stripUndefinedDeep,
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
    providerSlug?: string;
    mode: 'chat' | 'writing' | 'coding' | 'file' | 'image' | 'video' | 'motion-video';
    inputTokens: number;
    outputTokens: number;
    creditsCharged: number;
    estimatedCostUsd?: number;
    latencyMs?: number;
    status?: 'success' | 'error' | 'aborted';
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

  const cleanProviderSlug = clampString(entry.providerSlug, 80, '');
  const cleanCost =
    typeof entry.estimatedCostUsd === 'number' && Number.isFinite(entry.estimatedCostUsd)
      ? Math.max(0, Math.min(10000, entry.estimatedCostUsd))
      : undefined;
  const cleanLatency =
    typeof entry.latencyMs === 'number' && Number.isFinite(entry.latencyMs)
      ? Math.max(0, Math.min(600000, Math.round(entry.latencyMs)))
      : undefined;
  const cleanStatus =
    entry.status === 'success' || entry.status === 'error' || entry.status === 'aborted'
      ? entry.status
      : undefined;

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
      ...(cleanProviderSlug ? { providerSlug: cleanProviderSlug } : {}),
      mode: normalizeUsageLogMode(entry.mode),
      inputTokens: Math.max(0, Math.min(2000000, Number(entry.inputTokens) || 0)),
      outputTokens: Math.max(0, Math.min(2000000, Number(entry.outputTokens) || 0)),
      creditsCharged: Math.max(0, Math.min(1000000, Number(entry.creditsCharged) || 0)),
      ...(cleanCost !== undefined ? { estimatedCostUsd: cleanCost } : {}),
      ...(cleanLatency !== undefined ? { latencyMs: cleanLatency } : {}),
      ...(cleanStatus ? { status: cleanStatus } : {}),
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

function clampMapKeys<T extends Record<string, unknown>>(obj: T | undefined | null, maxKeys: number): T {
  if (!obj || typeof obj !== 'object') return {} as T;
  const entries = Object.entries(obj).slice(0, maxKeys);
  return Object.fromEntries(entries) as T;
}

function sanitizeBrandingMapForCloud(
  raw: CloudPlatformSettingsPayload['providerFamilyBranding']
): CloudPlatformSettingsPayload['providerFamilyBranding'] {
  const entries = Object.entries(raw || {}).slice(0, 40);
  const out: CloudPlatformSettingsPayload['providerFamilyBranding'] = {};
  let serializedBytes = 0;
  for (const [fid, val] of entries) {
    if (!val || typeof val !== 'object') continue;
    const item = { ...val };
    if (typeof item.logoUrl === 'string' && item.logoUrl.startsWith('data:')) {
      if (item.logoUrl.length > 60_000 || serializedBytes + item.logoUrl.length > 350_000) {
        item.logoUrl = null;
      } else {
        serializedBytes += item.logoUrl.length;
      }
    }
    out[fid] = stripUndefinedDeep(item);
  }
  return out;
}

function sanitizeSettingsForFirestore(
  settings: CloudPlatformSettingsPayload,
  updatedBy?: string
): Record<string, unknown> {
  return stripUndefinedDeep({
    siteName: clampString(settings.siteName, 80, 'SostaAI'),
    tagline: clampString(settings.tagline, 200, 'One Workspace. Multiple AI Models.'),
    supportEmail: clampString(settings.supportEmail, 254, 'support@sostaai.com'),
    allowRegistration: Boolean(settings.allowRegistration),
    defaultFreeCredits: Math.max(0, Math.min(10_000_000, Math.round(Number(settings.defaultFreeCredits) || 0))),
    maintenanceMode: Boolean(settings.maintenanceMode),
    maintenanceMessage: clampString(settings.maintenanceMessage, 400, ''),
    announcementEnabled: Boolean(settings.announcementEnabled),
    announcementText: clampString(settings.announcementText, 400, ''),
    guestChatEnabled: Boolean(settings.guestChatEnabled),
    guestChatLimit: Math.max(0, Math.min(100, Math.round(Number(settings.guestChatLimit) || 0))),
    voiceChatEnabled: Boolean(settings.voiceChatEnabled),
    imageStudioEnabled: Boolean(settings.imageStudioEnabled),
    videoStudioEnabled: Boolean(settings.videoStudioEnabled),
    fileUploadEnabled: Boolean(settings.fileUploadEnabled),
    defaultNewUserModelId: clampString(settings.defaultNewUserModelId, 120, 'mdl-or-gpt6-luna'),
    backgroundModelId: clampString(settings.backgroundModelId, 120, 'auto'),
    openrouterProfitMarginPercent: Math.max(
      0,
      Math.min(85, Math.round((Number(settings.openrouterProfitMarginPercent) || 0) * 10) / 10)
    ),
    globalSystemPrompt: clampString(settings.globalSystemPrompt, 2000, ''),
    providerFamilyVisibility: clampMapKeys(settings.providerFamilyVisibility, 40),
    providerFamilyBranding: sanitizeBrandingMapForCloud(settings.providerFamilyBranding),
    promoCampaign: clampMapKeys(settings.promoCampaign as unknown as Record<string, unknown>, 20),
    trioAgentConfig: clampMapKeys(settings.trioAgentConfig as unknown as Record<string, unknown>, 20),
    visualBrowserConfig: clampMapKeys(settings.visualBrowserConfig as unknown as Record<string, unknown>, 20),
    motionVideoConfig: clampMapKeys(settings.motionVideoConfig as unknown as Record<string, unknown>, 25),
    ...(settings.fileStudioConfig
      ? { fileStudioConfig: clampMapKeys(settings.fileStudioConfig as unknown as Record<string, unknown>, 20) }
      : {}),
    mcpGlobalConfig: clampMapKeys(settings.mcpGlobalConfig as unknown as Record<string, unknown>, 20),
    modelCount: Math.max(0, Math.min(5000, Math.round(Number(settings.modelCount) || 0))),
    planCount: Math.max(0, Math.min(100, Math.round(Number(settings.planCount) || 0))),
    ...(updatedBy ? { updatedBy: clampString(updatedBy, 254, '') } : {}),
    updatedAt: serverTimestamp(),
  });
}

function sanitizeCatalogForFirestore(
  catalog: CloudCatalogPayload,
  updatedBy?: string
): Record<string, unknown> {
  const providers = (catalog.providers || []).slice(0, 50).map((p) => stripUndefinedDeep(p));
  const plans = (catalog.plans || []).slice(0, 50).map((pl) => stripUndefinedDeep(pl));
  let models = (catalog.models || []).slice(0, 250).map((m) => stripUndefinedDeep(m));

  // Ensure document fits comfortably inside Firestore's 1 MiB document limit
  const approxJsonBytes = JSON.stringify({ providers, plans, models }).length;
  if (approxJsonBytes > 750_000) {
    models = models.map((m) => ({
      ...m,
      logoUrl: m.logoUrl && m.logoUrl.startsWith('data:') ? null : m.logoUrl,
    }));
  }

  return stripUndefinedDeep({
    providers,
    models,
    plans,
    ...(updatedBy ? { updatedBy: clampString(updatedBy, 254, '') } : {}),
    updatedAt: serverTimestamp(),
  });
}

function sanitizePaymentsForFirestore(
  payments: AdminCloudSnapshot['payments'],
  updatedBy?: string
): Record<string, unknown> {
  const m = payments.manualPayment;
  const ag = payments.automatedGateways;
  const rawRate = Number(m.bdtRate);
  const safeRate =
    Number.isFinite(rawRate) && rawRate >= 50 && rawRate <= 500 ? Math.round(rawRate) : 122;

  return stripUndefinedDeep({
    enabled: Boolean(m.enabled),
    bkashEnabled: Boolean(m.bkashEnabled),
    bkashNumber: m.bkashNumber.trim().slice(0, 20),
    bkashAccountType: normalizeManualAccountType(m.bkashAccountType),
    nagadEnabled: Boolean(m.nagadEnabled),
    nagadNumber: m.nagadNumber.trim().slice(0, 20),
    nagadAccountType: normalizeManualAccountType(m.nagadAccountType),
    bdtRate: safeRate,
    instructions: m.instructions.trim().slice(0, 600),
    stripeEnabled: Boolean(ag.stripe),
    sslcommerzEnabled: Boolean(ag.sslcommerz),
    bkashTokenizedEnabled: Boolean(ag.bkash),
    ...(updatedBy ? { updatedBy: clampString(updatedBy, 254, '') } : {}),
    updatedAt: serverTimestamp(),
  });
}

function buildUsageLogFingerprint(
  email: string,
  modelId: string,
  credits: number,
  inputTokens: number,
  createdAtIso: string
): string {
  const ms = Date.parse(createdAtIso);
  const bucket10s = Number.isFinite(ms) ? Math.floor(ms / 10000) : 0;
  return `${email.trim().toLowerCase()}|${modelId}|${Math.round(credits)}|${Math.round(inputTokens)}|${bucket10s}`;
}

export async function loadAllCloudAdminBackups(): Promise<
  CloudRestorePayload & { hasAnyCloudData: boolean }
> {
  if (isBrowserOffline()) {
    return { hasAnyCloudData: false };
  }
  const currentUser = auth.currentUser;
  const hasVerifiedAdminAuth = Boolean(
    currentUser?.emailVerified && (await hasFirestoreAdminPermission(currentUser))
  );

  const safeGet = async (col: string, id: string) => {
    try {
      const snap = await getDoc(doc(db, col, id));
      return snap.exists() ? snap.data() : null;
    } catch {
      return null;
    }
  };

  const [
    settingsData,
    catalogData,
    paymentsData,
    securityData,
    mcpData,
    accountsData,
    usageData,
  ] = await Promise.all([
    safeGet('appConfig', 'settings'),
    safeGet('appConfig', 'catalog'),
    safeGet('appConfig', 'payments'),
    hasVerifiedAdminAuth ? safeGet('adminVault', 'security') : Promise.resolve(null),
    hasVerifiedAdminAuth ? safeGet('adminVault', 'mcpServers') : Promise.resolve(null),
    hasVerifiedAdminAuth ? safeGet('adminVault', 'accounts') : Promise.resolve(null),
    hasVerifiedAdminAuth ? safeGet('adminVault', 'usage') : Promise.resolve(null),
  ]);

  let firestoreUsersDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
  if (hasVerifiedAdminAuth) {
    try {
      const usersSnap = await getDocs(query(collection(db, 'users'), limit(500)));
      firestoreUsersDocs = usersSnap.docs.map((d) => ({ id: d.id, data: d.data() }));
    } catch {
      firestoreUsersDocs = [];
    }
  }

  const rawDocs = [
    settingsData,
    catalogData,
    paymentsData,
    securityData,
    mcpData,
    accountsData,
    usageData,
  ].filter(Boolean) as Array<Record<string, unknown>>;

  const timestamps = rawDocs
    .map((d) => (d.updatedAt ? timestampToIso(d.updatedAt) : null))
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .sort();
  const cloudUpdatedAt = timestamps.length > 0 ? timestamps[timestamps.length - 1] : null;

  const payload: CloudRestorePayload & { hasAnyCloudData: boolean } = {
    hasAnyCloudData: false,
    cloudUpdatedAt,
  };

  if (settingsData && typeof settingsData.siteName === 'string') {
    const { updatedAt: _u, updatedBy: _b, ...rest } = settingsData;
    payload.settings = rest as Partial<CloudPlatformSettingsPayload>;
  }

  if (catalogData) {
    payload.catalog = {
      providers: Array.isArray(catalogData.providers) ? catalogData.providers : undefined,
      models: Array.isArray(catalogData.models) ? catalogData.models : undefined,
      plans: Array.isArray(catalogData.plans) ? catalogData.plans : undefined,
    };
  }

  if (paymentsData) {
    const rawRate = Number(paymentsData.bdtRate);
    const bdtRate =
      Number.isFinite(rawRate) && rawRate >= 50 && rawRate <= 500 ? Math.round(rawRate) : 122;
    const hasAuto =
      typeof paymentsData.stripeEnabled === 'boolean' ||
      typeof paymentsData.sslcommerzEnabled === 'boolean' ||
      typeof paymentsData.bkashTokenizedEnabled === 'boolean';
    payload.payments = {
      manualPayment: {
        enabled: paymentsData.enabled !== false,
        bkashEnabled: paymentsData.bkashEnabled !== false,
        bkashNumber:
          typeof paymentsData.bkashNumber === 'string'
            ? paymentsData.bkashNumber.trim().slice(0, 20)
            : '',
        bkashAccountType: normalizeManualAccountType(paymentsData.bkashAccountType),
        nagadEnabled: paymentsData.nagadEnabled !== false,
        nagadNumber:
          typeof paymentsData.nagadNumber === 'string'
            ? paymentsData.nagadNumber.trim().slice(0, 20)
            : '',
        nagadAccountType: normalizeManualAccountType(paymentsData.nagadAccountType),
        bdtRate,
        instructions:
          typeof paymentsData.instructions === 'string' ? paymentsData.instructions.trim() : '',
      },
      ...(hasAuto
        ? {
            automatedGateways: {
              stripe: Boolean(paymentsData.stripeEnabled),
              sslcommerz: Boolean(paymentsData.sslcommerzEnabled),
              bkash: Boolean(paymentsData.bkashTokenizedEnabled),
            },
          }
        : {}),
    };
  }

  if (securityData) {
    payload.security = {
      adminPortalPath:
        typeof securityData.adminPortalPath === 'string'
          ? securityData.adminPortalPath
          : undefined,
      adminGoogleOnly:
        typeof securityData.adminGoogleOnly === 'boolean'
          ? securityData.adminGoogleOnly
          : undefined,
    } as Partial<CloudAdminSecurityPayload>;
  }

  if (mcpData && Array.isArray(mcpData.servers)) {
    payload.mcpServers = mcpData.servers as CloudMcpServerBackupItem[];
  }

  const deletedUserEmails = Array.isArray(accountsData?.deletedUserEmails)
    ? accountsData.deletedUserEmails
        .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
        .map((e) => e.trim().toLowerCase())
    : [];
  const deletedSet = new Set(deletedUserEmails.filter((e) => !isOwnerAdminEmail(e)));

  const mergedUsers: CloudUserBackupItem[] = Array.isArray(accountsData?.users)
    ? ([...accountsData.users] as CloudUserBackupItem[])
    : [];
  const knownUserEmails = new Set(
    mergedUsers.map((u) => String(u.email || '').trim().toLowerCase()).filter(Boolean)
  );
  const defaultFreeCredits =
    typeof settingsData?.defaultFreeCredits === 'number' &&
    Number.isFinite(settingsData.defaultFreeCredits)
      ? Math.max(0, Math.round(settingsData.defaultFreeCredits))
      : 150000;
  const uidToEmail = new Map<string, string>();

  for (const userDoc of firestoreUsersDocs) {
    const d = userDoc.data;
    const rawEmail = typeof d.email === 'string' ? d.email.trim().toLowerCase() : '';
    const uid = sanitizeId(String(d.uid || userDoc.id), 'usr');
    if (!rawEmail) continue;
    uidToEmail.set(uid, rawEmail);
    if (deletedSet.has(rawEmail) || knownUserEmails.has(rawEmail)) {
      continue;
    }
    knownUserEmails.add(rawEmail);
    const createdAt = timestampToIso(d.createdAt);
    const updatedAt = timestampToIso(d.updatedAt);
    const renewsAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    mergedUsers.push({
      id: `usr-fb-${uid}`.slice(0, 80),
      email: rawEmail,
      name: clampString(
        typeof d.displayName === 'string' ? d.displayName : rawEmail.split('@')[0],
        100,
        'SostaAI User'
      ),
      role: isOwnerAdminEmail(rawEmail) ? 'admin' : 'user',
      status: 'active',
      creditsBalance:
        typeof d.creditsBalance === 'number' && Number.isFinite(d.creditsBalance)
          ? Math.max(0, Math.round(d.creditsBalance))
          : defaultFreeCredits,
      planId: typeof d.planId === 'string' && d.planId ? d.planId : 'plan-free',
      billingCycle: d.billingCycle === 'yearly' ? 'yearly' : 'monthly',
      cycleRenewsAt: renewsAt,
      defaultModelId:
        typeof d.defaultModelId === 'string' && d.defaultModelId
          ? d.defaultModelId
          : 'mdl-or-gpt6-luna',
      phone: null,
      totpEnabled: false,
      hasPassword: false,
      createdAt,
      updatedAt,
      profileOnly: true,
    });
  }

  if (accountsData || mergedUsers.length > 0) {
    payload.accounts = {
      users: mergedUsers,
      subscriptions: Array.isArray(accountsData?.subscriptions) ? accountsData.subscriptions : [],
      payments: Array.isArray(accountsData?.payments) ? accountsData.payments : [],
      ...(deletedUserEmails.length > 0 ? { deletedUserEmails } : {}),
    } as Partial<CloudAdminAccountsPayload>;
  }

  const vaultUsageLogs: CloudUsageLogBackupItem[] = Array.isArray(usageData?.usageLogs)
    ? ([...usageData.usageLogs] as CloudUsageLogBackupItem[])
    : [];
  const seenLogIds = new Set(vaultUsageLogs.map((l) => l.id).filter(Boolean));
  const seenFingerprints = new Set(
    vaultUsageLogs.map((l) =>
      buildUsageLogFingerprint(
        l.userEmail || '',
        l.modelId,
        Number(l.creditsUsed) || 0,
        Number(l.inputTokens) || 0,
        l.createdAt || ''
      )
    )
  );

  // Also scan per-user Firestore /users/{uid}/usageLogs to capture any Gmail-user activity
  // logged directly from the browser before the last admin cloud sync.
  if (hasVerifiedAdminAuth && firestoreUsersDocs.length > 0) {
    const recentUserDocs = [...firestoreUsersDocs]
      .sort((a, b) => timestampToIso(b.data.updatedAt).localeCompare(timestampToIso(a.data.updatedAt)))
      .slice(0, 60);
    for (let i = 0; i < recentUserDocs.length; i += 8) {
      const batch = recentUserDocs.slice(i, i + 8);
      const batchResults = await Promise.allSettled(
        batch.map(async (uDoc) => {
          const uid = sanitizeId(String(uDoc.data.uid || uDoc.id), 'usr');
          const email = uidToEmail.get(uid) || '';
          if (!email || deletedSet.has(email)) return [] as CloudUsageLogBackupItem[];
          const logsSnap = await getDocs(
            query(collection(db, 'users', uid, 'usageLogs'), limit(100))
          );
          return logsSnap.docs.map((lDoc) => {
            const d = lDoc.data();
            const createdAt = timestampToIso(d.createdAt);
            const id = String(d.id || lDoc.id);
            const modelId = String(d.modelId || 'mdl-or-gpt6-luna');
            const inputTokens = Math.max(0, Number(d.inputTokens) || 0);
            const outputTokens = Math.max(0, Number(d.outputTokens) || 0);
            const creditsUsed = Math.max(0, Number(d.creditsCharged) || 0);
            const estimatedCostUsd =
              typeof d.estimatedCostUsd === 'number' && Number.isFinite(d.estimatedCostUsd)
                ? Math.max(0, d.estimatedCostUsd)
                : 0;
            const latencyMs =
              typeof d.latencyMs === 'number' && Number.isFinite(d.latencyMs)
                ? Math.max(0, Math.round(d.latencyMs))
                : 0;
            const status: 'success' | 'error' | 'aborted' =
              d.status === 'error' || d.status === 'aborted' ? d.status : 'success';
            return {
              id,
              userId: `usr-fb-${uid}`.slice(0, 80),
              userEmail: email,
              conversationId: null,
              modelId,
              providerSlug:
                typeof d.providerSlug === 'string' && d.providerSlug.trim()
                  ? d.providerSlug.trim().slice(0, 80)
                  : 'unknown',
              mode: typeof d.mode === 'string' ? d.mode : 'chat',
              inputTokens,
              outputTokens,
              creditsUsed,
              estimatedCostUsd,
              latencyMs,
              status,
              errorMessage: null,
              quotaWeight: 1,
              isTrio: false,
              createdAt,
            } satisfies CloudUsageLogBackupItem;
          });
        })
      );

      for (const res of batchResults) {
        if (res.status !== 'fulfilled') continue;
        for (const item of res.value) {
          const fp = buildUsageLogFingerprint(
            item.userEmail || '',
            item.modelId,
            item.creditsUsed,
            item.inputTokens,
            item.createdAt
          );
          if (seenLogIds.has(item.id) || seenFingerprints.has(fp)) {
            continue;
          }
          seenLogIds.add(item.id);
          seenFingerprints.add(fp);
          vaultUsageLogs.push(item);
        }
      }
    }
  }

  const creditTransactions = Array.isArray(usageData?.creditTransactions)
    ? usageData.creditTransactions
    : [];
  const usageRollups = Array.isArray(usageData?.usageRollups) ? usageData.usageRollups : [];

  if (
    usageData ||
    vaultUsageLogs.length > 0 ||
    creditTransactions.length > 0 ||
    usageRollups.length > 0
  ) {
    payload.usage = {
      usageLogs: vaultUsageLogs.slice(0, 800),
      creditTransactions: creditTransactions.slice(0, 500),
      usageRollups: usageRollups.slice(0, 300),
    } as Partial<CloudAdminUsagePayload>;
  }

  payload.hasAnyCloudData =
    rawDocs.length > 0 ||
    Boolean(payload.accounts?.users && payload.accounts.users.length > 0) ||
    Boolean(payload.usage?.usageLogs && payload.usage.usageLogs.length > 0);

  return payload;
}

async function hasFirestoreAdminPermission(currentUser: FirebaseUser): Promise<boolean> {
  if (!currentUser.emailVerified) return false;
  if (isOwnerAdminEmail(currentUser.email)) return true;
  try {
    const adminSnap = await getDoc(doc(db, 'admins', currentUser.uid));
    return adminSnap.exists();
  } catch {
    return false;
  }
}

export async function ensureFirestoreAdminRecord(): Promise<boolean> {
  if (isBrowserOffline()) return false;
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified || !currentUser.email) return false;
  try {
    const adminRef = doc(db, 'admins', currentUser.uid);
    const existingSnap = await getDoc(adminRef);
    if (existingSnap.exists()) return true;
    if (!isOwnerAdminEmail(currentUser.email)) return false;
    await setDoc(adminRef, {
      uid: currentUser.uid,
      email: clampString(currentUser.email.trim().toLowerCase(), 254, 'admin@sostaai.com'),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function saveFullCloudAdminBackups(
  snapshot: AdminCloudSnapshot,
  updatedBy?: string
): Promise<{ ok: boolean; savedCount: number; failedDocs: string[]; errorMessage?: string }> {
  if (isBrowserOffline()) {
    return {
      ok: false,
      savedCount: 0,
      failedDocs: ['offline'],
      errorMessage: 'Browser is offline. Reconnect to sync settings to Firestore.',
    };
  }
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    return {
      ok: false,
      savedCount: 0,
      failedDocs: ['unauthenticated'],
      errorMessage: 'Google Admin session not connected. Connect Google Cloud Sync to save permanently.',
    };
  }

  const isAuthorizedAdmin = await hasFirestoreAdminPermission(currentUser);
  if (!isAuthorizedAdmin) {
    return {
      ok: false,
      savedCount: 0,
      failedDocs: ['unauthorized'],
      errorMessage: `Google account ${currentUser.email || 'signed in'} is not an authorized owner admin. Switch to your owner Google account to sync cloud settings.`,
    };
  }

  void ensureFirestoreAdminRecord();

  const effectiveUpdatedBy = clampString(
    updatedBy || currentUser.email || 'admin@sostaai.com',
    254,
    'admin@sostaai.com'
  );

  const safePath = clampString(snapshot.security?.adminPortalPath || '/zelora-admin', 64, '/zelora-admin');
  const normalizedPath = safePath.startsWith('/') ? safePath : `/${safePath}`;

  const writes: Array<{ key: string; col: string; id: string; data: Record<string, unknown> }> = [
    {
      key: 'appConfig/settings',
      col: 'appConfig',
      id: 'settings',
      data: sanitizeSettingsForFirestore(snapshot.settings, effectiveUpdatedBy),
    },
    {
      key: 'appConfig/catalog',
      col: 'appConfig',
      id: 'catalog',
      data: sanitizeCatalogForFirestore(snapshot.catalog, effectiveUpdatedBy),
    },
    {
      key: 'appConfig/payments',
      col: 'appConfig',
      id: 'payments',
      data: sanitizePaymentsForFirestore(snapshot.payments, effectiveUpdatedBy),
    },
    {
      key: 'adminVault/security',
      col: 'adminVault',
      id: 'security',
      data: stripUndefinedDeep({
        docType: 'security',
        adminPortalPath: normalizedPath.length >= 2 ? normalizedPath : '/zelora-admin',
        adminGoogleOnly: Boolean(snapshot.security?.adminGoogleOnly),
        updatedBy: effectiveUpdatedBy,
        updatedAt: serverTimestamp(),
      }),
    },
    {
      key: 'adminVault/mcpServers',
      col: 'adminVault',
      id: 'mcpServers',
      data: stripUndefinedDeep({
        docType: 'mcpServers',
        servers: (snapshot.mcpServers || []).slice(0, 100),
        updatedBy: effectiveUpdatedBy,
        updatedAt: serverTimestamp(),
      }),
    },
    {
      key: 'adminVault/accounts',
      col: 'adminVault',
      id: 'accounts',
      data: stripUndefinedDeep({
        docType: 'accounts',
        users: (snapshot.accounts?.users || []).slice(0, 500),
        subscriptions: (snapshot.accounts?.subscriptions || []).slice(0, 500),
        payments: (snapshot.accounts?.payments || []).slice(0, 500),
        deletedUserEmails: (snapshot.accounts?.deletedUserEmails || []).slice(0, 200),
        updatedBy: effectiveUpdatedBy,
        updatedAt: serverTimestamp(),
      }),
    },
    (() => {
      let usageLogs = (snapshot.usage?.usageLogs || []).slice(0, 800).map((u) => ({
        ...u,
        errorMessage: u.errorMessage ? u.errorMessage.slice(0, 200) : null,
      }));
      let creditTransactions = (snapshot.usage?.creditTransactions || []).slice(0, 500).map((t) => ({
        ...t,
        description: t.description.slice(0, 200),
      }));
      const usageRollups = (snapshot.usage?.usageRollups || []).slice(0, 300);

      // Keep adminVault/usage comfortably below Firestore's 1 MiB document size cap
      for (const factor of [1, 0.7, 0.45, 0.25]) {
        const logsSlice = factor === 1 ? usageLogs : usageLogs.slice(0, Math.floor(usageLogs.length * factor));
        const txSlice = factor === 1 ? creditTransactions : creditTransactions.slice(0, Math.floor(creditTransactions.length * factor));
        const approxBytes = JSON.stringify({
          usageLogs: logsSlice,
          creditTransactions: txSlice,
          usageRollups,
        }).length;
        if (approxBytes <= 650_000 || factor === 0.25) {
          usageLogs = logsSlice;
          creditTransactions = txSlice;
          break;
        }
      }

      return {
        key: 'adminVault/usage',
        col: 'adminVault',
        id: 'usage',
        data: stripUndefinedDeep({
          docType: 'usage',
          usageLogs,
          creditTransactions,
          usageRollups,
          updatedBy: effectiveUpdatedBy,
          updatedAt: serverTimestamp(),
        }),
      };
    })(),
  ];

  const results = await Promise.allSettled(
    writes.map((w) => setDoc(doc(db, w.col, w.id), w.data))
  );

  const failedDocs: string[] = [];
  const errorReasons: string[] = [];
  let savedCount = 0;
  results.forEach((res, idx) => {
    if (res.status === 'fulfilled') {
      savedCount += 1;
    } else {
      const key = writes[idx].key;
      failedDocs.push(key);
      const rawErr = res.reason as { code?: string; message?: string } | undefined;
      const reason = rawErr?.code || rawErr?.message || 'write failed';
      errorReasons.push(`${key}: ${reason}`);
      console.error(`[FirestoreSync] Admin cloud backup failed for ${key}:`, rawErr);
    }
  });

  const errorMessage =
    failedDocs.length > 0
      ? errorReasons.some((r) => r.includes('permission-denied'))
        ? `Firestore permission denied for ${currentUser.email || 'this Google account'} (${failedDocs.join(', ')}). Sign in with an authorized owner Google account.`
        : `Cloud backup failed for ${failedDocs.join(', ')} (${errorReasons[0]}).`
      : undefined;

  return {
    ok: failedDocs.length === 0,
    savedCount,
    failedDocs,
    errorMessage,
  };
}

export interface ReconcileAdminCloudResult {
  action: 'restored' | 'backed_up' | 'in_sync' | 'skipped' | 'error';
  sections?: string[];
  snapshot?: AdminCloudSnapshot;
  failedDocs?: string[];
  errorMessage?: string;
  cloudUpdatedAt?: string | null;
}

let inflightCloudReconcile: Promise<ReconcileAdminCloudResult> | null = null;

export async function reconcileAdminCloudState(params: {
  getSnapshot: () => Promise<AdminCloudSnapshot>;
  restoreSnapshot: (payload: CloudRestorePayload) => Promise<{
    ok: boolean;
    restored: boolean;
    sections: string[];
    snapshot: AdminCloudSnapshot;
  }>;
  updatedBy?: string;
  forcePushLocal?: boolean;
  forcePullCloud?: boolean;
}): Promise<ReconcileAdminCloudResult> {
  if (isBrowserOffline()) {
    return {
      action: 'skipped',
      errorMessage: 'Browser is offline.',
    };
  }
  if (!auth.currentUser?.emailVerified) {
    return {
      action: 'skipped',
      errorMessage: 'Connect your Google Admin account to enable Firestore cloud sync.',
    };
  }
  if (!(await hasFirestoreAdminPermission(auth.currentUser))) {
    return {
      action: 'error',
      errorMessage: `Google account ${auth.currentUser.email || 'signed in'} is not an authorized owner admin. Switch to your owner Google account to sync cloud settings.`,
    };
  }
  if (inflightCloudReconcile) {
    return inflightCloudReconcile;
  }

  const run = (async (): Promise<ReconcileAdminCloudResult> => {
    try {
      void ensureFirestoreAdminRecord();
      const [localSnapshot, cloudBackup] = await Promise.all([
        params.getSnapshot(),
        loadAllCloudAdminBackups(),
      ]);

      if (params.forcePullCloud) {
        if (!cloudBackup.hasAnyCloudData) {
          return {
            action: 'skipped',
            snapshot: localSnapshot,
            errorMessage: 'No Firestore cloud backup exists yet. Click Sync Now to create one.',
          };
        }
        const restoreRes = await params.restoreSnapshot({
          ...cloudBackup,
          force: true,
        });
        return {
          action: restoreRes.restored ? 'restored' : 'in_sync',
          sections: restoreRes.sections,
          snapshot: restoreRes.snapshot,
          cloudUpdatedAt: cloudBackup.cloudUpdatedAt ?? new Date().toISOString(),
        };
      }

      if (params.forcePushLocal || !cloudBackup.hasAnyCloudData) {
        const pushRes = await saveFullCloudAdminBackups(localSnapshot, params.updatedBy);
        if (!pushRes.ok) {
          return {
            action: 'error',
            snapshot: localSnapshot,
            failedDocs: pushRes.failedDocs,
            errorMessage: pushRes.errorMessage,
          };
        }
        return {
          action: 'backed_up',
          snapshot: localSnapshot,
          cloudUpdatedAt: new Date().toISOString(),
        };
      }

      const localMs = localSnapshot.localModifiedAt
        ? Date.parse(localSnapshot.localModifiedAt)
        : Number.NaN;
      const cloudMs = cloudBackup.cloudUpdatedAt
        ? Date.parse(cloudBackup.cloudUpdatedAt)
        : Number.NaN;

      const localEmails = new Set(
        (localSnapshot.accounts?.users || []).map((u) => String(u.email || '').trim().toLowerCase())
      );
      const localDeletedEmails = new Set(
        (localSnapshot.accounts?.deletedUserEmails || []).map((e) => e.trim().toLowerCase())
      );
      const localLogIds = new Set((localSnapshot.usage?.usageLogs || []).map((l) => l.id));
      const localTxIds = new Set((localSnapshot.usage?.creditTransactions || []).map((t) => t.id));
      const localRollupKeys = new Set(
        (localSnapshot.usage?.usageRollups || []).map(
          (r) => `${r.day}|${r.modelId}|${r.providerSlug}|${r.mode}`
        )
      );

      const hasMissingCloudAccountsOrUsage =
        (cloudBackup.accounts?.users || []).some((u) => {
          const em = String(u.email || '').trim().toLowerCase();
          return em && !localEmails.has(em) && (!localDeletedEmails.has(em) || isOwnerAdminEmail(em));
        }) ||
        (cloudBackup.usage?.usageLogs || []).some((l) => l.id && !localLogIds.has(l.id)) ||
        (cloudBackup.usage?.creditTransactions || []).some((t) => t.id && !localTxIds.has(t.id)) ||
        (cloudBackup.usage?.usageRollups || []).some(
          (r) => !localRollupKeys.has(`${r.day}|${r.modelId}|${r.providerSlug}|${r.mode}`)
        );

      // Also detect if server only had public appConfig restored at startup while adminVault
      // (security / mcpServers / accounts / usage) or newly signed-in Firestore users/usage have not been hydrated yet.
      const needsVaultHydration =
        !localSnapshot.hasLocalAdminChanges ||
        hasMissingCloudAccountsOrUsage ||
        (Number.isFinite(cloudMs) && Number.isFinite(localMs) && cloudMs > localMs + 1500);

      let workingSnapshot = localSnapshot;
      let mergedFromCloud = false;
      let restoredSections: string[] = [];

      if (needsVaultHydration) {
        const restoreRes = await params.restoreSnapshot({
          ...cloudBackup,
          force: false,
        });
        if (restoreRes.restored) {
          workingSnapshot = restoreRes.snapshot;
          mergedFromCloud = true;
          restoredSections = restoreRes.sections;
        }
      }

      const cloudEmailsSet = new Set(
        (cloudBackup.accounts?.users || []).map((u) => String(u.email || '').trim().toLowerCase())
      );
      const cloudLogIdsSet = new Set((cloudBackup.usage?.usageLogs || []).map((l) => l.id));
      const hasLocalOnlyUsersOrUsage =
        (workingSnapshot.accounts?.users || []).some(
          (u) => !cloudEmailsSet.has(String(u.email || '').trim().toLowerCase())
        ) ||
        (workingSnapshot.usage?.usageLogs || []).some((l) => !cloudLogIdsSet.has(l.id));

      const missingVaultInCloud =
        !cloudBackup.security ||
        !cloudBackup.mcpServers ||
        !cloudBackup.accounts ||
        !cloudBackup.usage;

      const shouldPushToCloud =
        missingVaultInCloud ||
        hasLocalOnlyUsersOrUsage ||
        (Number.isFinite(localMs) && (!Number.isFinite(cloudMs) || localMs > cloudMs + 1000));

      if (shouldPushToCloud) {
        const pushRes = await saveFullCloudAdminBackups(workingSnapshot, params.updatedBy);
        if (!pushRes.ok) {
          return {
            action: mergedFromCloud ? 'restored' : 'error',
            ...(mergedFromCloud ? { sections: restoredSections } : {}),
            snapshot: workingSnapshot,
            failedDocs: pushRes.failedDocs,
            errorMessage: pushRes.errorMessage,
          };
        }
        return {
          action: mergedFromCloud ? 'restored' : 'backed_up',
          ...(mergedFromCloud ? { sections: restoredSections } : {}),
          snapshot: workingSnapshot,
          cloudUpdatedAt: new Date().toISOString(),
        };
      }

      if (mergedFromCloud) {
        return {
          action: 'restored',
          sections: restoredSections,
          snapshot: workingSnapshot,
          cloudUpdatedAt: cloudBackup.cloudUpdatedAt ?? new Date().toISOString(),
        };
      }

      return {
        action: 'in_sync',
        snapshot: workingSnapshot,
        cloudUpdatedAt: cloudBackup.cloudUpdatedAt ?? null,
      };
    } catch (err) {
      return {
        action: 'error',
        errorMessage: err instanceof Error ? err.message : 'Cloud sync reconciliation failed.',
      };
    } finally {
      inflightCloudReconcile = null;
    }
  })();

  inflightCloudReconcile = run;
  return run;
}

export async function upsertFirestoreSkill(
  uid: string,
  skill: {
    id: string;
    name: string;
    description: string;
    instructions: string;
    sourceType: UserSkillRecord['sourceType'];
    isEnabled: boolean;
  }
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(skill.id, 'skl');
  const path = `users/${safeUid}/skills/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'skills', safeId);

  const name = clampString(skill.name, SKILL_NAME_MAX_LEN, 'Custom Skill');
  const description = clampString(skill.description, SKILL_DESCRIPTION_MAX_LEN, '');
  const instructions = clampString(skill.instructions, SKILL_INSTRUCTIONS_MAX_LEN, 'Be helpful.');
  const sourceType = normalizeSkillSourceType(skill.sourceType, 'custom');
  const isEnabled = Boolean(skill.isEnabled);

  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(path, () => upsertFirestoreSkill(uid, skill));
    return;
  }

  const hasUserDoc = await ensureActiveUserDocExists(safeUid);
  if (!hasUserDoc) {
    scheduleRetryWhenOnline(path, () => upsertFirestoreSkill(uid, skill));
    return;
  }

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: safeId,
        userId: safeUid,
        name,
        description,
        instructions,
        sourceType,
        isEnabled,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name,
        description,
        instructions,
        sourceType,
        isEnabled,
        updatedAt: serverTimestamp(),
      });
    }
    pendingOnlineRetries.delete(path);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(path, () => upsertFirestoreSkill(uid, skill));
      return;
    }
    if (isFirestorePermissionError(error)) {
      // Optional cloud mirror: SQLite persistence succeeds even before updated firestore.rules are deployed externally
      return;
    }
    reportFirestoreFailure(error, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreSkill(uid: string, skillId: string): Promise<boolean> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(skillId, 'skl');
  const path = `users/${safeUid}/skills/${safeId}`;
  if (isBrowserOffline()) {
    scheduleRetryWhenOnline(`delete:${path}`, async () => {
      await deleteFirestoreSkill(uid, skillId);
    });
    return true;
  }
  const hasUserDoc = await ensureActiveUserDocExists(safeUid);
  if (!hasUserDoc) {
    return false;
  }
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'skills', safeId));
    pendingOnlineRetries.delete(`delete:${path}`);
    return true;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      scheduleRetryWhenOnline(`delete:${path}`, async () => {
        await deleteFirestoreSkill(uid, skillId);
      });
      return true;
    }
    if (isFirestorePermissionError(error)) {
      return false;
    }
    reportFirestoreFailure(error, OperationType.DELETE, path);
    return false;
  }
}

export function subscribeFirestoreSkills(
  uid: string,
  onSkills: (skills: UserSkillRecord[]) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'usr');
  const path = `users/${safeUid}/skills`;
  const q = query(
    collection(db, 'users', safeUid, 'skills'),
    where('userId', '==', safeUid),
    limit(50)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: UserSkillRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            userId: String(data.userId || safeUid),
            name: String(data.name || 'Custom Skill'),
            description: String(data.description || ''),
            instructions: String(data.instructions || ''),
            sourceType: normalizeSkillSourceType(data.sourceType, 'custom'),
            isEnabled: data.isEnabled !== false,
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onSkills(items);
    },
    (error) => {
      if (isFirestorePermissionError(error) || isFirestoreOfflineError(error)) {
        return;
      }
      reportFirestoreFailure(error, OperationType.LIST, path);
    }
  );
}
