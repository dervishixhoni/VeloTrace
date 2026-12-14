import { useRef } from 'react';
import { FileUp, Link2 } from 'lucide-react';

interface ImportTabProps {
  urlInput: string;
  setUrlInput: (value: string) => void;
  isImportingUrl: boolean;
  importError: string | null;
  importStatus: string | null;
  gpxUploadError: string | null;
  handleImportUrl: (e: React.FormEvent) => Promise<void>;
  handleGpxFileChange: (
    e: React.ChangeEvent<HTMLInputElement>
  ) => Promise<void>;
}

export function ImportTab({
  urlInput,
  setUrlInput,
  isImportingUrl,
  importError,
  importStatus,
  gpxUploadError,
  handleImportUrl,
  handleGpxFileChange,
}: ImportTabProps) {
  const gpxFileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <div>
          <h2 className="hidden lg:block font-display text-sm font-bold text-topo-ink">
            Import Google Maps Route Link
          </h2>
          <p className="text-xs text-topo-muted lg:mt-1 leading-relaxed">
            Paste a Google Maps directions URL from desktop or mobile (including{' '}
            <span className="font-mono">maps.app.goo.gl</span> shortlinks) to
            extract stops and build an elevation-smoothed GPX track.
          </p>
        </div>

        <form onSubmit={handleImportUrl} className="space-y-3">
          <div>
            <label
              htmlFor="maps-url-input"
              className="block text-xs font-medium text-topo-ink mb-1.5"
            >
              Google Maps URL
            </label>
            <textarea
              id="maps-url-input"
              rows={3}
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://www.google.com/maps/dir/..."
              className="w-full p-3 text-xs font-mono bg-topo-canvas text-topo-ink border border-topo-border rounded-md focus:outline-none focus:border-trail-accent resize-none"
            />
          </div>

          {importError && (
            <div
              role="alert"
              className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md text-xs text-red-800 dark:text-red-200"
            >
              {importError}
            </div>
          )}

          {importStatus && (
            <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-md text-xs text-emerald-900 dark:text-emerald-200">
              {importStatus}
            </div>
          )}

          <button
            type="submit"
            disabled={isImportingUrl || !urlInput.trim()}
            className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-50 rounded-md transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap min-h-[44px]"
          >
            <Link2 className="w-3.5 h-3.5" />
            {isImportingUrl ? 'Resolving Route...' : 'Import Route'}
          </button>
        </form>
      </div>

      <div className="pt-4 border-t border-topo-border space-y-2.5">
        <div>
          <h3 className="font-display text-sm font-bold text-topo-ink">
            Smooth an Existing .GPX File
          </h3>
          <p className="text-xs text-topo-muted mt-1 leading-relaxed">
            Upload any GPX file to remove single-segment DEM grade spikes,
            compare raw vs. smoothed max grade, and re-export a clean GPX 1.1
            track.
          </p>
        </div>

        <input
          ref={gpxFileInputRef}
          type="file"
          accept=".gpx,application/gpx+xml,text/xml"
          onChange={handleGpxFileChange}
          className="hidden"
        />

        {gpxUploadError && (
          <div
            role="alert"
            className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md text-xs text-red-800 dark:text-red-200"
          >
            {gpxUploadError}
          </div>
        )}

        <button
          type="button"
          onClick={() => gpxFileInputRef.current?.click()}
          className="w-full py-3 px-4 border border-dashed border-topo-border hover:border-trail-accent bg-topo-canvas/60 hover:bg-topo-canvas rounded-md text-xs font-medium text-topo-ink transition-colors inline-flex items-center justify-center gap-2 min-h-[44px]"
        >
          <FileUp className="w-4 h-4 text-trail-accent" />
          Select .GPX File to Smooth &amp; Inspect
        </button>
      </div>
    </div>
  );
}
