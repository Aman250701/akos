/**
 * Shared shell geometry constants matching CSS breakpoints in src/styles/os.css.
 */
export const DESKTOP_TOP_BAR_HEIGHT = 34;
export const MOBILE_TOP_BAR_HEIGHT = 38;
export const DESKTOP_DOCK_SAFE_BOTTOM = 78;
export const MOBILE_DOCK_SAFE_BOTTOM = 74;
export const MOBILE_BREAKPOINT = 768;
export const TABLET_BREAKPOINT = 1024;

export function isMobileViewport(width?: number): boolean {
  const w = width ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  return w < MOBILE_BREAKPOINT;
}

export function isTabletViewport(width?: number): boolean {
  const w = width ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  return w >= MOBILE_BREAKPOINT && w <= TABLET_BREAKPOINT;
}

export function getTopBarHeight(width?: number): number {
  return isMobileViewport(width) ? MOBILE_TOP_BAR_HEIGHT : DESKTOP_TOP_BAR_HEIGHT;
}

export function getDockSafeBottom(width?: number): number {
  return isMobileViewport(width) ? MOBILE_DOCK_SAFE_BOTTOM : DESKTOP_DOCK_SAFE_BOTTOM;
}
