import type { ConversationBundle } from '../types';
import { isDisplayableMessage, reconstructActiveThread } from '../tree';

export interface MarkdownExportOptions {
  /** Include YAML-style metadata header (default: true) */
  includeMetadata?: boolean;
  /** Export only the active thread or all branches chronologically (default: false) */
  includeAllBranches?: boolean;
  /** Optional custom active leaf ID (when user switched branches in UI) */
  activeLeafId?: string | null;
}

function formatIsoDate(ts: number): string {
  try {
    return new Date(ts).toISOString();
  } catch {
    return '';
  }
}

function roleHeading(role: string, modelSlug?: string): string {
  if (role === 'user') return '## User';
  if (role === 'assistant') {
    return modelSlug ? `## Assistant (${modelSlug})` : '## Assistant';
  }
  if (role === 'tool') return '## Tool';
  return `## ${role}`;
}

/**
 * Exports a conversation bundle into clean, Obsidian/Notion-compatible Markdown.
 */
export function exportConversationToMarkdown(
  bundle: ConversationBundle,
  options: MarkdownExportOptions = {}
): string {
  const {
    includeMetadata = true,
    includeAllBranches = false,
    activeLeafId,
  } = options;
  const { conversation, messages } = bundle;

  const lines: string[] = [];

  if (includeMetadata) {
    lines.push('---');
    lines.push(`title: "${conversation.title.replace(/"/g, '\\"')}"`);
    lines.push(`conversation_id: "${conversation.id}"`);
    lines.push(`created_at: "${formatIsoDate(conversation.createdAt)}"`);
    lines.push(`updated_at: "${formatIsoDate(conversation.updatedAt)}"`);
    if (conversation.modelSlug) {
      lines.push(`model: "${conversation.modelSlug}"`);
    }
    if (conversation.tags.length > 0) {
      lines.push(`tags: [${conversation.tags.map((t) => `"${t}"`).join(', ')}]`);
    }
    lines.push('---', '');
  }

  lines.push(`# ${conversation.title}`, '');

  const orderedNodes = includeAllBranches
    ? [...messages]
        .filter(isDisplayableMessage)
        .sort((a, b) => a.createdAt - b.createdAt)
    : reconstructActiveThread(messages, activeLeafId ?? conversation.currentNodeId).map(
        (item) => item.node
      );

  for (const node of orderedNodes) {
    lines.push(roleHeading(node.role, node.metadata?.modelSlug));
    lines.push(`_${formatIsoDate(node.createdAt)}_`, '');

    if (node.metadata?.attachments && node.metadata.attachments.length > 0) {
      const attList = node.metadata.attachments
        .map((a) => `\`${a.name}\` (${a.mimeType})`)
        .join(', ');
      lines.push(`> **Attachments:** ${attList}`, '');
    }

    lines.push(node.content.trim(), '');

    if (node.metadata?.citations && node.metadata.citations.length > 0) {
      lines.push('**Sources:**');
      for (const cite of node.metadata.citations) {
        lines.push(`- [${cite.title}](${cite.url})`);
      }
      lines.push('');
    }

    lines.push('---', '');
  }

  return lines.join('\n').trimEnd() + '\n';
}
