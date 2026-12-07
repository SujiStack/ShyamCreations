import React from 'react';

interface JewelleryCardSkeletonProps {
  /** 'home' matches the Overview preview card; 'catalogue' matches the Jewellery page card. */
  variant?: 'home' | 'catalogue';
}

/**
 * Pulsing placeholder shown in place of a jewellery card while the catalogue
 * data is still being fetched, so the grid keeps its layout instead of
 * flashing blank/mock cards.
 */
export const JewelleryCardSkeleton: React.FC<JewelleryCardSkeletonProps> = ({ variant = 'catalogue' }) => {
  if (variant === 'home') {
    return (
      <div aria-hidden="true" className="bg-[var(--sc-surface)] rounded-2xl overflow-hidden border border-[var(--sc-border)] lux-card-shadow flex flex-col animate-pulse">
        <div className="h-64 sm:h-72 bg-[var(--sc-accent-warm)]" />
        <div className="p-5 space-y-3 flex-1">
          <div className="h-5 w-3/4 rounded-md bg-[var(--sc-accent-warm)]" />
          <div className="h-4 w-1/3 rounded-md bg-[var(--sc-accent-warm)]" />
          <div className="h-4 w-1/2 rounded-md bg-[var(--sc-accent-warm)]" />
        </div>
      </div>
    );
  }

  return (
    <div aria-hidden="true" className="bg-[var(--sc-bg-soft)] rounded-3xl overflow-hidden relative border border-[var(--sc-border)]/30 animate-pulse">
      <div className="aspect-[4/5] bg-[var(--sc-surface)]" />
      <div className="p-4 space-y-3">
        <div className="h-5 w-4/5 rounded-md bg-[var(--sc-accent-warm)]" />
        <div className="h-4 w-2/3 rounded-md bg-[var(--sc-accent-warm)]" />
        <div className="h-7 w-full rounded-xl bg-[var(--sc-accent-warm)]" />
        <div className="grid grid-cols-1 gap-2 pt-1">
          <div className="h-11 rounded-xl bg-[var(--sc-accent-warm)]" />
          <div className="h-11 rounded-xl bg-[var(--sc-accent-warm)]" />
        </div>
      </div>
    </div>
  );
};

export default JewelleryCardSkeleton;
