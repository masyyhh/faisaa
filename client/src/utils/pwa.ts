/**
 * Checks whether the application is running in an installed PWA standalone mode
 * (iOS Add-to-Home-Screen or Android WebAPK / Standalone window).
 */
export function isPwaStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true ||
    document.referrer.includes('android-app://')
  );
}
