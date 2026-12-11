import test from 'node:test';
import assert from 'node:assert/strict';
import type { Conversation, ProjectRecord } from '../../shared/types';
import { reconcileConversations, reconcileProjects } from './conversationHistoryUtils';

function makeConv(overrides: Partial<Conversation> & { id: string }): Conversation {
  return {
    userId: 'usr-1',
    title: 'Sample Chat',
    mode: 'chat',
    modelId: 'mdl-or-gpt6-luna',
    isSaved: false,
    isPinned: false,
    projectId: null,
    createdAt: '2026-12-10T01:00:00.000Z',
    updatedAt: '2026-12-10T01:00:00.000Z',
    ...overrides,
  };
}

test('reconcileConversations excludes tombstoned deleted IDs from both server and cloud sources', () => {
  const server = [makeConv({ id: 'conv-1', title: 'Local Chat' })];
  const cloud = [
    makeConv({ id: 'conv-1', title: 'Local Chat' }),
    makeConv({ id: 'conv-cloud-only', title: 'Cloud Chat' }),
    makeConv({ id: 'conv-keep', title: 'Keep Me', updatedAt: '2026-12-10T02:00:00.000Z' }),
  ];

  const result = reconcileConversations({
    serverConversations: server,
    cloudConversations: cloud,
    deletedIds: new Set(['conv-1', 'conv-cloud-only']),
  });

  assert.deepEqual(
    result.map((c) => c.id),
    ['conv-keep']
  );
});

test('reconcileConversations returns empty list cleanly when last cloud chat is removed', () => {
  const result = reconcileConversations({
    serverConversations: [],
    cloudConversations: [],
    deletedIds: new Set(['conv-last']),
  });
  assert.deepEqual(result, []);
});

test('reconcileConversations merges fresher metadata while preserving messageCount and filters consistently', () => {
  const server = [
    makeConv({
      id: 'conv-a',
      title: 'Old Title',
      messageCount: 8,
      projectId: 'proj-1',
      updatedAt: '2026-12-10T01:00:00.000Z',
    }),
  ];
  const cloud = [
    makeConv({
      id: 'conv-a',
      title: 'Renamed Cloud Title',
      isPinned: true,
      projectId: 'proj-1',
      updatedAt: '2026-12-10T03:00:00.000Z',
    }),
    makeConv({
      id: 'conv-b',
      title: 'Other Project Chat',
      projectId: 'proj-2',
      updatedAt: '2026-12-10T04:00:00.000Z',
    }),
  ];

  const result = reconcileConversations({
    serverConversations: server,
    cloudConversations: cloud,
    deletedIds: new Set(),
    activeProjectId: 'proj-1',
    searchQuery: 'renamed',
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'conv-a');
  assert.equal(result[0].title, 'Renamed Cloud Title');
  assert.equal(result[0].messageCount, 8);
  assert.equal(result[0].isPinned, true);
});

test('reconcileProjects excludes deleted projects and merges cloud-only projects', () => {
  const serverProjects: ProjectRecord[] = [
    {
      id: 'proj-1',
      userId: 'usr-1',
      name: 'Main',
      createdAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z',
    },
  ];
  const cloudProjects: ProjectRecord[] = [
    {
      id: 'proj-2',
      userId: 'usr-1',
      name: 'Cloud Folder',
      createdAt: '2026-12-10T02:00:00.000Z',
      updatedAt: '2026-12-10T02:00:00.000Z',
    },
  ];

  const result = reconcileProjects({
    serverProjects,
    cloudProjects,
    deletedIds: new Set(['proj-1']),
  });
  assert.deepEqual(
    result.map((p) => p.id),
    ['proj-2']
  );
});
