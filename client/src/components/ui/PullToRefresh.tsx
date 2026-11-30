import React, { useState, useRef, useEffect, useCallback, ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics';

interface PullToRefreshProps {
  onRefresh: () => Promise<any>;
  children: ReactNode;
  threshold?: number;
}

export function PullToRefresh({
  onRefresh,
  children,
  threshold = 65,
}: PullToRefreshProps) {
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const startY = useRef(0);
  const isPulling = useRef(false);
  const hasTriggeredHaptic = useRef(false);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (window.scrollY === 0 && !refreshing) {
      startY.current = e.touches[0].clientY;
      isPulling.current = true;
      hasTriggeredHaptic.current = false;
    } else {
      isPulling.current = false;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isPulling.current || refreshing) return;
    const currentY = e.touches[0].clientY;
    const diff = currentY - startY.current;

    if (diff > 0 && window.scrollY === 0) {
      // Damped curve for natural iOS-like physics
      const distance = Math.min(diff * 0.45, 100);
      setPullDistance(distance);

      if (distance >= threshold && !hasTriggeredHaptic.current) {
        triggerHaptic('light');
        hasTriggeredHaptic.current = true;
      }
    } else {
      setPullDistance(0);
      isPulling.current = false;
    }
  };

  const handleTouchEnd = async () => {
    if (!isPulling.current || refreshing) return;
    isPulling.current = false;

    if (pullDistance >= threshold) {
      setRefreshing(true);
      setPullDistance(threshold * 0.7);
      triggerHaptic('medium');
      try {
        await onRefresh();
        triggerHaptic('success');
      } catch {
        // Silently complete
      } finally {
        setRefreshing(false);
        setPullDistance(0);
      }
    } else {
      setPullDistance(0);
    }
  };

  const progress = Math.min(pullDistance / threshold, 1);
  const rotation = progress * 360;

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="relative min-h-full"
    >
      {/* Pull Indicator */}
      <div
        className="overflow-hidden flex items-center justify-center transition-all duration-200 pointer-events-none"
        style={{
          height: `${pullDistance}px`,
          opacity: progress,
        }}
      >
        <div className="flex items-center gap-2 py-1 px-3 rounded-full bg-white/[0.06] border border-white/[0.08] backdrop-blur-md text-zinc-300 text-[11px] font-medium shadow-lg">
          <RefreshCw
            className={`w-3.5 h-3.5 text-indigo-400 ${refreshing ? 'animate-spin' : ''}`}
            style={{
              transform: refreshing ? undefined : `rotate(${rotation}deg)`,
              transition: refreshing ? undefined : 'transform 0.1s linear',
            }}
          />
          <span>{refreshing ? 'Refreshing balances...' : pullDistance >= threshold ? 'Release to refresh' : 'Pull to refresh'}</span>
        </div>
      </div>

      {children}
    </div>
  );
}

export default PullToRefresh;
