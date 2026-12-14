export function Toast({ message }: { message: string }) {
  return (
    <div className="absolute bottom-3 left-3 z-20 px-3.5 py-2 bg-topo-ink text-topo-canvas text-xs font-medium rounded-md shadow-md">
      {message}
    </div>
  );
}
