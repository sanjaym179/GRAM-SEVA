import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 inline-flex items-center gap-2 rounded-lg bg-[#173B57] border border-[#F4A340] px-3.5 py-2 text-xs font-semibold text-white"
    >
      <WifiOff className="w-4 h-4 text-[#F4A340] shrink-0" aria-hidden="true" />
      <span>Offline Mode — Showing cached pages</span>
    </div>
  );
}
