import React from 'react';

interface JewelleryLoadMoreProps {
  hasMore: boolean;
  isLoading?: boolean;
  error?: string | null;
  onLoadMore?: () => void;
}

/**
 * Pagination control for the jewellery catalogue grid — "Load More" fetches
 * the next page of images from the parent handler and renders a calm fallback
 * while the next photos are being fetched.
 */
export const JewelleryLoadMore: React.FC<JewelleryLoadMoreProps> = ({
  hasMore,
  isLoading = false,
  error,
  onLoadMore,
}) => {
  if (error) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
        <span className="material-symbols-outlined text-4xl text-[var(--sc-text-dim)]">cloud_off</span>
        <p className="text-xs text-[var(--sc-text-dim)] max-w-sm">{error}</p>
        {onLoadMore && (
          <button
            onClick={onLoadMore}
            className="btn-emerald px-6 py-3 text-white font-bold rounded-xl text-[10px] tracking-[0.14em] uppercase cursor-pointer"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  if (!hasMore) return null;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2.5 py-10">
        <span className="material-symbols-outlined text-2xl text-[var(--sc-emerald)] animate-spin">progress_indicator</span>
        <span className="text-[10px] uppercase tracking-[0.2em] text-[var(--sc-text-dim)]">Loading more photos…</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3 mt-2">
      <button
        onClick={onLoadMore}
        disabled={!onLoadMore}
        className="btn-emerald px-8 py-3.5 text-white font-bold rounded-xl flex items-center gap-2 text-[10px] tracking-[0.14em] uppercase cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
      >
        <span className="material-symbols-outlined text-base">images</span>
        Load More Photos
      </button>
      <span className="text-[10px] uppercase tracking-[0.2em] text-[var(--sc-text-dim)]">Load the next set of photos</span>
    </div>
  );
};

export default JewelleryLoadMore;
