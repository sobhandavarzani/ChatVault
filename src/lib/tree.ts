import type { MessageNode } from './types';

export interface BranchInfo {
  /** 1-based index of the active node among its siblings */
  currentIndex: number;
  /** Total number of visible siblings sharing the same parent */
  totalSiblings: number;
  /** Ordered sibling node IDs */
  siblingIds: string[];
}

export interface ThreadMessageItem {
  node: MessageNode;
  branch: BranchInfo;
}

/**
 * Determines whether a message node should be shown in the conversation timeline.
 * Skips empty structural root/system placeholders and hidden metadata messages.
 */
export function isDisplayableMessage(node: MessageNode): boolean {
  if (node.metadata?.isHidden) return false;
  if (node.role === 'system') return false;
  if (node.role === 'tool' && !node.content.trim()) return false;
  const hasAttachments = (node.metadata?.attachments?.length ?? 0) > 0;
  return node.content.trim().length > 0 || hasAttachments;
}

/**
 * Builds a lookup map of message nodes by ID.
 */
export function buildNodeMap(messages: MessageNode[]): Map<string, MessageNode> {
  const map = new Map<string, MessageNode>();
  for (const msg of messages) {
    map.set(msg.id, msg);
  }
  return map;
}

/**
 * Finds the best leaf node when currentNodeId is missing or invalid.
 */
export function findLatestLeafNodeId(messages: MessageNode[]): string | null {
  if (messages.length === 0) return null;
  const nodeMap = buildNodeMap(messages);

  // Prefer nodes that have no existing children in the map (true leaves)
  const leaves = messages.filter(
    (m) => m.childrenIds.filter((cid) => nodeMap.has(cid)).length === 0
  );
  const candidates = leaves.length > 0 ? leaves : messages;

  let best = candidates[0];
  for (const c of candidates) {
    if (c.createdAt > best.createdAt) {
      best = c;
    }
  }
  return best.id;
}

/**
 * Walks downward from a given node following the latest/last child until a leaf is reached.
 * Used when the user switches to an alternate branch so the rest of that branch unfolds.
 */
export function descendToLatestLeaf(
  startNodeId: string,
  nodeMap: Map<string, MessageNode>
): string {
  const visited = new Set<string>();
  let currentId = startNodeId;

  while (true) {
    if (visited.has(currentId)) break;
    visited.add(currentId);

    const node = nodeMap.get(currentId);
    if (!node) break;

    const validChildren = node.childrenIds.filter((cid) => nodeMap.has(cid) && !visited.has(cid));
    if (validChildren.length === 0) break;

    // Pick the newest child (or last in childrenIds if timestamps match)
    let nextId = validChildren[validChildren.length - 1];
    let latestTime = nodeMap.get(nextId)?.createdAt ?? 0;
    for (const cid of validChildren) {
      const childTime = nodeMap.get(cid)?.createdAt ?? 0;
      if (childTime > latestTime) {
        latestTime = childTime;
        nextId = cid;
      }
    }
    currentId = nextId;
  }

  return currentId;
}

/**
 * Reconstructs the linear active thread by walking backward from `activeLeafId`
 * (or `currentNodeId`) via `parentId` to the root, then reversing.
 * Also computes sibling branch metadata for every displayable message.
 */
export function reconstructActiveThread(
  messages: MessageNode[],
  activeLeafId?: string | null,
  options: { includeHidden?: boolean } = {}
): ThreadMessageItem[] {
  if (messages.length === 0) return [];

  const nodeMap = buildNodeMap(messages);
  let cursorId =
    activeLeafId && nodeMap.has(activeLeafId)
      ? activeLeafId
      : findLatestLeafNodeId(messages);

  if (!cursorId) return [];

  // If the passed cursor has children, descend to its leaf so switching a branch shows the full branch
  const cursorNode = nodeMap.get(cursorId);
  if (cursorNode && cursorNode.childrenIds.some((cid) => nodeMap.has(cid))) {
    cursorId = descendToLatestLeaf(cursorId, nodeMap);
  }

  // Build parent -> ordered children lookup (combining explicit childrenIds and parentId back-references)
  const childrenByParent = new Map<string | null, string[]>();
  const addChild = (parentId: string | null, childId: string) => {
    const existing = childrenByParent.get(parentId);
    if (!existing) {
      childrenByParent.set(parentId, [childId]);
    } else if (!existing.includes(childId)) {
      existing.push(childId);
    }
  };

  for (const msg of messages) {
    for (const cid of msg.childrenIds) {
      if (nodeMap.has(cid)) {
        addChild(msg.id, cid);
      }
    }
  }
  for (const msg of messages) {
    const parentKey = msg.parentId && nodeMap.has(msg.parentId) ? msg.parentId : null;
    addChild(parentKey, msg.id);
  }

  // Walk up from leaf to root with cycle guard
  const chain: MessageNode[] = [];
  const visited = new Set<string>();
  let curr: string | null = cursorId;

  while (curr && !visited.has(curr)) {
    visited.add(curr);
    const node = nodeMap.get(curr);
    if (!node) break;
    chain.push(node);
    curr = node.parentId && nodeMap.has(node.parentId) ? node.parentId : null;
  }

  chain.reverse();

  const items: ThreadMessageItem[] = [];
  for (const node of chain) {
    if (!options.includeHidden && !isDisplayableMessage(node)) {
      continue;
    }

    const parentKey = node.parentId && nodeMap.has(node.parentId) ? node.parentId : null;
    const rawSiblings = childrenByParent.get(parentKey) ?? [node.id];

    // Keep siblings that are either displayable themselves or lead to displayable descendants
    const visibleSiblings = options.includeHidden
      ? rawSiblings
      : rawSiblings.filter((sid) => {
          const sNode = nodeMap.get(sid);
          if (!sNode) return false;
          if (isDisplayableMessage(sNode)) return true;
          return hasDisplayableDescendant(sid, nodeMap);
        });

    const siblingIds = visibleSiblings.includes(node.id)
      ? visibleSiblings
      : [node.id];
    const currentIndex = Math.max(0, siblingIds.indexOf(node.id)) + 1;

    items.push({
      node,
      branch: {
        currentIndex,
        totalSiblings: siblingIds.length,
        siblingIds,
      },
    });
  }

  return items;
}

function hasDisplayableDescendant(
  startId: string,
  nodeMap: Map<string, MessageNode>
): boolean {
  const stack = [startId];
  const seen = new Set<string>();

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);

    const node = nodeMap.get(id);
    if (!node) continue;
    if (isDisplayableMessage(node)) return true;

    for (const cid of node.childrenIds) {
      if (!seen.has(cid)) stack.push(cid);
    }
  }
  return false;
}

/**
 * Counts displayable messages across an entire conversation tree.
 */
export function countDisplayableMessages(messages: MessageNode[]): number {
  let count = 0;
  for (const msg of messages) {
    if (isDisplayableMessage(msg)) count++;
  }
  return count;
}
