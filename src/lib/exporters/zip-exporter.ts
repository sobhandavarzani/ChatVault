import JSZip from 'jszip';
import type { ConversationBundle } from '../types';
import { exportBundlesToJson } from './json-exporter';
import { exportConversationToMarkdown } from './markdown-exporter';
import { exportConversationToHtml } from './html-exporter';

export function sanitizeFilename(name: string, fallback = 'chat'): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/\s+/g, '_')
    .trim()
    .slice(0, 64);
  return cleaned || fallback;
}

export function buildBackupZipFilename(prefix = 'chatvault-backup'): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
  ].join('');
  return `${prefix}-${stamp}.zip`;
}

function buildZipInstance(bundles: ConversationBundle[]): JSZip {
  const zip = new JSZip();

  // 1. Lossless machine-readable JSON backup (full trees)
  zip.file('backup.json', exportBundlesToJson(bundles));

  // 2. Human-readable Markdown + Printable HTML per conversation
  const mdFolder = zip.folder('markdown');
  const htmlFolder = zip.folder('html');
  const indexLines: string[] = [
    '# ChatVault Local Backup Index',
    `Exported: ${new Date().toISOString()}`,
    `Total conversations: ${bundles.length}`,
    '',
  ];

  const usedNames = new Set<string>();
  for (const bundle of bundles) {
    const datePrefix = new Date(bundle.conversation.updatedAt).toISOString().slice(0, 10);
    const shortId = bundle.conversation.id.slice(0, 8);
    let baseName = `${datePrefix}_${sanitizeFilename(bundle.conversation.title)}_${shortId}`;
    let counter = 2;
    while (usedNames.has(baseName)) {
      baseName = `${datePrefix}_${sanitizeFilename(bundle.conversation.title)}_${shortId}_${counter++}`;
    }
    usedNames.add(baseName);

    mdFolder?.file(`${baseName}.md`, exportConversationToMarkdown(bundle));
    htmlFolder?.file(`${baseName}.html`, exportConversationToHtml(bundle));
    indexLines.push(`- ${bundle.conversation.title} (${bundle.conversation.messageCount} msgs) -> markdown/${baseName}.md`);
  }

  zip.file('INDEX.md', indexLines.join('\n') + '\n');
  return zip;
}

/**
 * Generates a ZIP Blob (for direct download in Popup / Dashboard UI).
 */
export async function buildZipBlob(
  bundles: ConversationBundle[]
): Promise<{ blob: Blob; filename: string }> {
  const zip = buildZipInstance(bundles);
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return { blob, filename: buildBackupZipFilename() };
}

/**
 * Generates a base64 data URL for the ZIP (safe for MV3 Service Worker `browser.downloads.download`,
 * where `URL.createObjectURL` is unavailable).
 */
export async function buildZipBase64DataUrl(
  bundles: ConversationBundle[]
): Promise<{ dataUrl: string; filename: string }> {
  const zip = buildZipInstance(bundles);
  const base64 = await zip.generateAsync({
    type: 'base64',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return {
    dataUrl: `data:application/zip;base64,${base64}`,
    filename: buildBackupZipFilename(),
  };
}
