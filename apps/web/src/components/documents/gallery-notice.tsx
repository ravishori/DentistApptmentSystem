'use client';
import React from 'react';
import { ErrorState } from '@/components/ui/error-state';

interface Props {
  loading: boolean;
  /** Anything the last list/search request threw; undefined when it succeeded. */
  error?: unknown;
  /** Documents currently shown. */
  count: number;
  isSearching: boolean;
  canUpload: boolean;
  onRetry: () => void;
  onClearFilters: () => void;
}

/**
 * What to show instead of (or above) the document list. A failed request is an ERROR with a retry — never "No documents
 * yet", which would tell staff the patient has no files when we simply could not load them.
 */
export function GalleryNotice({ loading, error, count, isSearching, canUpload, onRetry, onClearFilters }: Props) {
  if (error !== undefined) {
    return <ErrorState error={error} title="Could not load documents" compact={count > 0} onRetry={onRetry} retrying={loading} />;
  }
  if (loading || count > 0) return null;
  return (
    <div className="text-center py-16 text-slate-500" role="status">
      <p className="font-medium">{isSearching ? 'No documents match your search' : 'No documents yet'}</p>
      {isSearching ? (
        <button type="button" onClick={onClearFilters} className="mt-2 text-sm text-blue-600 hover:text-blue-700">Clear filters</button>
      ) : (
        <p className="mt-1 text-sm text-slate-400">
          {canUpload ? 'Use Upload to add X-rays, reports or photos for this patient.' : 'Files uploaded for this patient will appear here.'}
        </p>
      )}
    </div>
  );
}
