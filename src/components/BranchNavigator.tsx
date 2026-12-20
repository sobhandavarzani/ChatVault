import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { BranchInfo } from '@/lib/tree';

interface BranchNavigatorProps {
  branch: BranchInfo;
  tooltip: string;
  onSelectBranch: (nodeId: string) => void;
}

export function BranchNavigator({
  branch,
  tooltip,
  onSelectBranch,
}: BranchNavigatorProps) {
  if (branch.totalSiblings <= 1) return null;

  const zeroIdx = branch.currentIndex - 1;
  const canPrev = zeroIdx > 0;
  const canNext = zeroIdx < branch.totalSiblings - 1;

  return (
    <div
      dir="ltr"
      title={tooltip}
      className="no-print inline-flex items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-100/80 px-1 py-0.5 text-xs font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300"
    >
      <button
        type="button"
        disabled={!canPrev}
        onClick={() => canPrev && onSelectBranch(branch.siblingIds[zeroIdx - 1])}
        className="rounded p-0.5 transition hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-700"
        aria-label="Previous branch"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <span className="px-1 tabular-nums">
        {branch.currentIndex} / {branch.totalSiblings}
      </span>
      <button
        type="button"
        disabled={!canNext}
        onClick={() => canNext && onSelectBranch(branch.siblingIds[zeroIdx + 1])}
        className="rounded p-0.5 transition hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-700"
        aria-label="Next branch"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
