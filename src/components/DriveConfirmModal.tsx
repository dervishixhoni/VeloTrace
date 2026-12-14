import { sanitizeRouteBaseName } from '../services/googleDrive';
import type { PendingDriveModal } from '../hooks/useDriveRoutes';

interface DriveConfirmModalProps {
  modal: PendingDriveModal;
  isExecuting: boolean;
  onCancel: () => void;
  onConfirmOverwrite: (asNewCopy: boolean) => Promise<void> | void;
  onConfirmDelete: () => Promise<void> | void;
}

// Confirmation Modal for Google Drive Overwrite or Delete
export function DriveConfirmModal({
  modal,
  isExecuting,
  onCancel,
  onConfirmOverwrite,
  onConfirmDelete,
}: DriveConfirmModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-confirm-title"
    >
      <div className="bg-topo-surface border border-topo-border rounded-lg w-full max-w-md shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-topo-border">
          <h2
            id="drive-confirm-title"
            className="font-display text-base font-bold text-topo-ink"
          >
            {modal.kind === 'overwrite'
              ? `Overwrite "${modal.existingRoute.name}" in Google Drive?`
              : `Delete "${modal.route.name}" from Google Drive?`}
          </h2>
        </div>

        <div className="p-5 text-xs text-topo-muted leading-relaxed space-y-2">
          {modal.kind === 'overwrite' ? (
            <>
              <p>
                A route named{' '}
                <span className="font-semibold text-topo-ink">
                  {modal.existingRoute.name}
                </span>{' '}
                already exists in your{' '}
                <span className="font-medium text-topo-ink">
                  VeloTrace Routes
                </span>{' '}
                folder.
              </p>
              <p>
                Overwriting will update both{' '}
                <span className="font-mono text-topo-ink">
                  {sanitizeRouteBaseName(modal.existingRoute.name)}
                  .json
                </span>{' '}
                and{' '}
                <span className="font-mono text-topo-ink">
                  {sanitizeRouteBaseName(modal.existingRoute.name)}
                  .gpx
                </span>
                .
              </p>
            </>
          ) : (
            <p>
              This will remove{' '}
              <span className="font-mono text-topo-ink">
                {sanitizeRouteBaseName(modal.route.name)}.json
              </span>{' '}
              and{' '}
              <span className="font-mono text-topo-ink">
                {sanitizeRouteBaseName(modal.route.name)}.gpx
              </span>{' '}
              from your{' '}
              <span className="font-medium text-topo-ink">
                VeloTrace Routes
              </span>{' '}
              folder in Google Drive.
            </p>
          )}
        </div>

        <div className="px-5 py-3.5 bg-topo-canvas border-t border-topo-border flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isExecuting}
            onClick={onCancel}
            className="px-3.5 py-2 text-xs font-medium text-topo-muted hover:text-topo-ink transition-colors whitespace-nowrap"
          >
            Cancel
          </button>

          {modal.kind === 'overwrite' ? (
            <>
              <button
                type="button"
                disabled={isExecuting}
                onClick={() => void onConfirmOverwrite(true)}
                className="px-3.5 py-2 text-xs font-medium text-topo-ink border border-topo-border bg-topo-surface hover:bg-topo-canvas rounded-md transition-colors whitespace-nowrap"
              >
                Save as Copy
              </button>
              <button
                type="button"
                disabled={isExecuting}
                onClick={() => void onConfirmOverwrite(false)}
                className="px-4 py-2 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                {isExecuting ? 'Updating...' : 'Overwrite'}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isExecuting}
              onClick={() => void onConfirmDelete()}
              className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
            >
              {isExecuting ? 'Deleting...' : 'Delete from Drive'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
