/**
 * Lightweight safe haptic feedback utility for mobile PWA interactions.
 */
export function triggerHaptic(type: 'light' | 'medium' | 'success' | 'warning' = 'light') {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      if (type === 'light') {
        navigator.vibrate(10);
      } else if (type === 'medium') {
        navigator.vibrate(20);
      } else if (type === 'success') {
        navigator.vibrate([10, 40, 15]);
      } else if (type === 'warning') {
        navigator.vibrate([25, 50, 25]);
      }
    } catch {
      // Ignore policy errors
    }
  }
}
