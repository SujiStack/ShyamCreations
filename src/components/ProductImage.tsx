import React, { useState, useEffect } from 'react';

interface ProductImageProps {
  src?: string | null;
  alt?: string;
  fallback?: string;
  className?: string;
  onClick?: (event: React.MouseEvent<HTMLImageElement>) => void;
}

const DEFAULT_PRODUCT_IMAGE =
  'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&q=80&w=800';

/**
 * Product image with loading / loaded / error states.
 * Shows a pulsing placeholder until the image (e.g. the Supabase upload) loads,
 * swaps to the real image on load, and falls back when loading fails.
 */
export const ProductImage: React.FC<ProductImageProps> = ({
  src,
  alt = '',
  fallback,
  className,
  onClick,
}) => {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const resolvedSrc = src || fallback || DEFAULT_PRODUCT_IMAGE;

  // Reset whenever a new image source is resolved (e.g. paging through the
  // multiple photos of a product) so the placeholder shows while it fetches.
  useEffect(() => {
    setStatus('loading');
  }, [resolvedSrc]);

  if (status === 'error') {
    return (
      <div
        className={`${className || 'w-full h-full'} bg-[var(--sc-accent-warm)] flex items-center justify-center overflow-hidden`}
        onClick={onClick as any}
      >
        <span className="material-symbols-outlined text-2xl text-[var(--sc-text-dim)]">image</span>
      </div>
    );
  }

  return (
    <div className={`${className || 'w-full h-full'} relative bg-[var(--sc-accent-warm)] flex items-center justify-center`}>
      {status === 'loading' && (
        <div className="absolute inset-0 bg-[var(--sc-accent-warm)] animate-pulse flex items-center justify-center overflow-hidden">
          <span className="material-symbols-outlined text-2xl text-[var(--sc-text-dim)]">image</span>
        </div>
      )}
      <img
        src={resolvedSrc}
        alt={alt}
        onClick={onClick}
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
        loading="lazy"
        decoding="async"
        className={className || 'w-full h-full'}
      />
    </div>
  );
};

export default ProductImage;
