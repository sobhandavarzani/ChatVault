import { describe, expect, it } from 'vitest';
import { reconstructActiveThread } from '@/lib/tree';
import type { MessageNode } from '@/lib/types';

function makeNode(partial: Partial<MessageNode> & { id: string }): MessageNode {
  return {
    conversationId: 'c1',
    parentId: null,
    childrenIds: [],
    role: 'user',
    content: 'msg',
    contentType: 'text',
    createdAt: 1000,
    ...partial,
  };
}

describe('reconstructActiveThread', () => {
  const tree: MessageNode[] = [
    makeNode({ id: 'root', role: 'system', content: '', childrenIds: ['u1'], metadata: { isHidden: true } }),
    makeNode({ id: 'u1', parentId: 'root', childrenIds: ['a1', 'a2'], role: 'user', content: 'Question 1', createdAt: 1001 }),
    makeNode({ id: 'a1', parentId: 'u1', childrenIds: ['u2-branch1'], role: 'assistant', content: 'Answer 1A', createdAt: 1002 }),
    makeNode({ id: 'u2-branch1', parentId: 'a1', childrenIds: [], role: 'user', content: 'Follow-up on 1A', createdAt: 1003 }),
    makeNode({ id: 'a2', parentId: 'u1', childrenIds: ['u2-branch2'], role: 'assistant', content: 'Answer 1B', createdAt: 1004 }),
    makeNode({ id: 'u2-branch2', parentId: 'a2', childrenIds: [], role: 'user', content: 'Follow-up on 1B', createdAt: 1005 }),
  ];

  it('reconstructs the active thread from leaf to root and computes sibling branches', () => {
    const thread = reconstructActiveThread(tree, 'u2-branch2');
    expect(thread.map((t) => t.node.id)).toEqual(['u1', 'a2', 'u2-branch2']);
    expect(thread[1].branch).toEqual({
      currentIndex: 2,
      totalSiblings: 2,
      siblingIds: ['a1', 'a2'],
    });
  });

  it('unfolds descendants when switching to an alternate intermediate branch node', () => {
    const thread = reconstructActiveThread(tree, 'a1');
    expect(thread.map((t) => t.node.id)).toEqual(['u1', 'a1', 'u2-branch1']);
    expect(thread[1].branch.currentIndex).toBe(1);
    expect(thread[1].branch.totalSiblings).toBe(2);
  });
});
