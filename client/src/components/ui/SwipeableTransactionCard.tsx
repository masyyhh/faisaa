import React, { useState, useRef, ReactNode } from 'react';
import { Edit3, Trash2 } from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics';

interface SwipeableTransactionCardProps {
  children: ReactNode;
  onEdit?: () => void;
  onDelete?: () => void;
  editLabel?: string;
  deleteLabel?: string;
}

export function SwipeableTransactionCard({
  children,
  onEdit,
  onDelete,
}: SwipeableTransactionCardProps) {
  const [offset, setOffset] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const startX = useRef(0);
  const startY = useRef(0);
  const isHorizontalSwipe = useRef(false);
  const hasTriggeredSnapHaptic = useRef(false);

  const ACTION_WIDTH = 130; // Total width of reveal buttons

  const handleTouchStart = (e: React.TouchEvent) => {
    startX.current = e.touches[0].clientX;
    startY.current = e.touches[0].clientY;
    isHorizontalSwipe.current = false;
    hasTriggeredSnapHaptic.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    const diffX = currentX - startX.current;
    const diffY = currentY - startY.current;

    // Detect if this is horizontal swipe vs vertical page scroll
    if (!isHorizontalSwipe.current) {
      if (Math.abs(diffX) > 10 && Math.abs(diffX) > Math.abs(diffY)) {
        isHorizontalSwipe.current = true;
      } else {
        return;
      }
    }

    if (isOpen) {
      // Swiping to close (diffX > 0)
      const newOffset = Math.min(0, Math.max(-ACTION_WIDTH, -ACTION_WIDTH + diffX));
      setOffset(newOffset);
    } else if (diffX < 0) {
      // Swiping to open (diffX < 0)
      const dampedDiff = Math.max(-ACTION_WIDTH * 1.15, diffX);
      setOffset(dampedDiff);

      if (Math.abs(dampedDiff) >= ACTION_WIDTH * 0.5 && !hasTriggeredSnapHaptic.current) {
        triggerHaptic('light');
        hasTriggeredSnapHaptic.current = true;
      }
    }
  };

  const handleTouchEnd = () => {
    if (!isHorizontalSwipe.current) return;

    if (isOpen) {
      if (offset > -ACTION_WIDTH * 0.7) {
        setOffset(0);
        setIsOpen(false);
      } else {
        setOffset(-ACTION_WIDTH);
        setIsOpen(true);
      }
    } else {
      if (offset < -ACTION_WIDTH * 0.4) {
        setOffset(-ACTION_WIDTH);
        setIsOpen(true);
        triggerHaptic('light');
      } else {
        setOffset(0);
        setIsOpen(false);
      }
    }
  };

  const closeSwipe = () => {
    setOffset(0);
    setIsOpen(false);
  };

  return (
    <div className="relative overflow-hidden group select-none">
      {/* Background Action Strip */}
      <div className="absolute inset-y-0 right-0 flex items-stretch z-0 bg-[#0B0C12] border-l border-white/[0.06]">
        {onEdit && (
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              closeSwipe();
              onEdit();
            }}
            className="w-[65px] flex flex-col items-center justify-center gap-1 bg-indigo-600/90 hover:bg-indigo-600 active:bg-indigo-700 text-white text-[10px] font-semibold transition-colors cursor-pointer"
            aria-label="Edit transaction"
          >
            <Edit3 className="w-4 h-4" />
            <span>Edit</span>
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            onClick={() => {
              triggerHaptic('medium');
              closeSwipe();
              onDelete();
            }}
            className="w-[65px] flex flex-col items-center justify-center gap-1 bg-rose-600/90 hover:bg-rose-600 active:bg-rose-700 text-white text-[10px] font-semibold transition-colors cursor-pointer"
            aria-label="Delete transaction"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete</span>
          </button>
        )}
      </div>

      {/* Foreground Content Card */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onClick={() => {
          if (isOpen) closeSwipe();
        }}
        style={{
          transform: `translateX(${offset}px)`,
          transition: isHorizontalSwipe.current ? 'none' : 'transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1)',
        }}
        className="relative z-10 bg-[#0E1017] transition-transform"
      >
        {children}
      </div>
    </div>
  );
}

export default SwipeableTransactionCard;
