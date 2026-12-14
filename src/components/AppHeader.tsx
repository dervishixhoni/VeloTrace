import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Download, Menu, Share2, X } from 'lucide-react';
import type { WorkbenchTab } from './workbench/types';

const NAV_ITEMS: ReadonlyArray<{ id: WorkbenchTab; label: string }> = [
  { id: 'builder', label: 'Route Builder' },
  { id: 'import', label: 'Import URL' },
  { id: 'climbs', label: 'Climbs' },
  { id: 'saved', label: 'Saved' },
];

interface AppHeaderProps {
  activeTab: WorkbenchTab;
  onTabChange: (tab: WorkbenchTab) => void;
  climbCount: number;
  savedRouteCount: number;
  isShareDisabled: boolean;
  onShare: () => Promise<void> | void;
  isExportDisabled: boolean;
  onExport: () => void;
}

export function AppHeader({
  activeTab,
  onTabChange,
  climbCount,
  savedRouteCount,
  isShareDisabled,
  onShare,
  isExportDisabled,
  onExport,
}: AppHeaderProps) {
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);

  return (
    <>
      {/* Header: [☰ + VeloTrace] on mobile; 3-zone [Brand — Nav — Export GPX] on desktop */}
      <header className="h-14 shrink-0 bg-topo-surface border-b border-topo-border px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-4 lg:gap-8 relative z-30">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsMobileNavOpen((open) => !open)}
            className="lg:hidden min-h-[44px] min-w-[44px] -ml-1.5 flex items-center justify-center rounded-md text-topo-ink hover:bg-topo-canvas transition-colors"
            aria-label={
              isMobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'
            }
            aria-expanded={isMobileNavOpen}
          >
            {isMobileNavOpen ? (
              <X className="w-5 h-5" />
            ) : (
              <Menu className="w-5 h-5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onTabChange('builder');
              setIsMobileNavOpen(false);
            }}
            className="font-display text-lg font-bold tracking-tight text-topo-ink whitespace-nowrap shrink-0"
          >
            VeloTrace
          </button>
        </div>

        {/* Desktop navigation links */}
        <nav
          aria-label="Workspace sections"
          className="hidden lg:flex items-center gap-7"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-topo-ink'
                    : 'text-topo-muted hover:text-topo-ink'
                }`}
              >
                {item.label}
                {isActive && (
                  <motion.span
                    layoutId="desktop-nav-underline"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute left-0 right-0 bottom-0 h-0.5 bg-trail-accent"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isShareDisabled}
            onClick={() => void onShare()}
            aria-label="Share route link"
            title="Share route link"
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs font-medium text-topo-ink bg-topo-canvas hover:bg-topo-border/40 border border-topo-border disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Share</span>
          </button>

          <button
            type="button"
            disabled={isExportDisabled}
            onClick={onExport}
            aria-label="Export GPX"
            title="Export GPX"
            className="inline-flex items-center justify-center gap-2 px-2.5 sm:px-4 py-2 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export GPX</span>
          </button>
        </div>
      </header>

      {/* Mobile hamburger drawer menu */}
      <AnimatePresence>
        {isMobileNavOpen && (
          <div className="lg:hidden relative z-30">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 top-14 bg-black/35 z-20"
              onClick={() => setIsMobileNavOpen(false)}
            />
            <motion.nav
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              aria-label="Mobile workspace sections"
              className="relative z-30 bg-topo-surface border-b border-topo-border shadow-lg px-3 py-2 flex flex-col gap-1"
            >
              {NAV_ITEMS.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onTabChange(item.id);
                      setIsMobileNavOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 min-h-[44px] rounded-md text-sm font-medium transition-colors flex items-center justify-between ${
                      isActive
                        ? 'bg-topo-canvas text-trail-accent font-semibold'
                        : 'text-topo-ink hover:bg-topo-canvas'
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.id === 'climbs' && climbCount > 0 && (
                      <span className="text-xs font-mono tabular-nums text-topo-muted">
                        {climbCount}
                      </span>
                    )}
                    {item.id === 'saved' && savedRouteCount > 0 && (
                      <span className="text-xs font-mono tabular-nums text-topo-muted">
                        {savedRouteCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </motion.nav>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
