import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  computeBackdropProgress,
  computeDrawerTranslateX,
  getDrawerWidthPx,
  resolveGestureAxis,
  shouldCloseDrawerOnFocusIn,
  shouldCloseDrawerOnKeyboardResize,
  shouldDismissKeyboardForDrawerOpen,
  shouldDrawerEndOpen,
  type DrawerGestureAxis,
} from '../lib/drawerGestureUtils';

interface MobileSwipeDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  containerRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}

const TRANSITION_MS = 280;
const DRAWER_TRANSITION = `transform ${TRANSITION_MS}ms cubic-bezier(0.19, 1, 0.22, 1)`;
const BACKDROP_TRANSITION = `opacity ${TRANSITION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`;

function hasBlockingModalOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.querySelector('[aria-modal="true"]:not([data-testid="mobile-drawer-root"])')
  );
}

function isEditableElement(el: EventTarget | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type.toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'hidden'].includes(type);
  }
  return el.isContentEditable;
}

function isElementInsideMobileDrawer(el: EventTarget | null): boolean {
  return el instanceof Element && Boolean(el.closest('[data-testid="mobile-drawer-root"]'));
}

/**
 * Dismisses the mobile soft keyboard whenever an input outside the drawer has focus.
 */
function dismissKeyboardOutsideDrawer(): void {
  if (typeof document === 'undefined') return;
  const active = document.activeElement;
  if (
    shouldDismissKeyboardForDrawerOpen({
      isOpeningDrawer: true,
      isActiveElementEditable: isEditableElement(active),
      isActiveElementInsideDrawer: isElementInsideMobileDrawer(active),
    }) &&
    active instanceof HTMLElement
  ) {
    active.blur();
  }
}

function shouldIgnoreSwipeStart(target: EventTarget | null, container: HTMLElement | null, isOpen: boolean): boolean {
  if (typeof window === 'undefined' || window.innerWidth >= 1024) {
    return true;
  }
  if (!isOpen && hasBlockingModalOpen()) {
    return true;
  }
  if (!(target instanceof Element)) {
    return false;
  }

  // Never hijack text cursor drag or range sliders inside form controls when closed
  if (!isOpen && target.closest('input, textarea, select, [contenteditable="true"]')) {
    return true;
  }

  // Respect horizontally scrollable elements (wide tables / code blocks) if they still have room to scroll left
  if (!isOpen) {
    let el: Element | null = target;
    while (el && el !== container) {
      if (el instanceof HTMLElement && el.scrollWidth > el.clientWidth + 2) {
        const overflowX = window.getComputedStyle(el).overflowX;
        if ((overflowX === 'auto' || overflowX === 'scroll') && el.scrollLeft > 2) {
          return true;
        }
      }
      el = el.parentElement;
    }
  }

  return false;
}

/**
 * ChatGPT-style mobile left sidebar drawer supporting:
 * - Swipe right anywhere on the workspace canvas to interactively pull open the left menu
 * - Swipe left anywhere on the screen (drawer or backdrop) to smoothly close the menu
 * - 60fps finger-tracking via direct DOM transforms without per-frame React re-renders
 */
export function MobileSwipeDrawer({
  open,
  onOpenChange,
  containerRef,
  children,
}: MobileSwipeDrawerProps) {
  const [mounted, setMounted] = useState(open);

  const openRef = useRef(open);
  const onOpenChangeRef = useRef(onOpenChange);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLButtonElement | null>(null);

  const isDraggingRef = useRef(false);
  const skipNextOpenAnimRef = useRef(false);
  const pendingDragXRef = useRef<number | null>(null);
  const pendingBackdropOpacityRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const openRafRef = useRef<number | null>(null);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  const clearTimers = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (openRafRef.current !== null) {
      cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
  };

  // Sync programmatic open / close transitions (menu button tap, backdrop tap, Escape, nav click)
  useEffect(() => {
    if (isDraggingRef.current) return;

    if (open) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      // Immediately dismiss any active mobile keyboard (e.g. chat composer) when sidebar opens
      dismissKeyboardOutsideDrawer();
      setMounted(true);
    } else if (mounted) {
      clearTimers();
      const panel = panelRef.current;
      const backdrop = backdropRef.current;
      if (panel) {
        panel.style.transition = DRAWER_TRANSITION;
        panel.style.transform = 'translate3d(-100%, 0, 0)';
      }
      if (backdrop) {
        backdrop.style.transition = BACKDROP_TRANSITION;
        backdrop.style.opacity = '0';
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        if (!openRef.current && !isDraggingRef.current) {
          setMounted(false);
        }
      }, TRANSITION_MS + 20);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Position newly mounted drawer synchronously before paint (either at live drag offset or animating in from -100%)
  useLayoutEffect(() => {
    if (!mounted) return;
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!panel || !backdrop) return;

    if (pendingDragXRef.current !== null) {
      panel.style.transition = 'none';
      panel.style.transform = `translate3d(${pendingDragXRef.current}px, 0, 0)`;
      backdrop.style.transition = 'none';
      backdrop.style.opacity = String(pendingBackdropOpacityRef.current ?? 0);
      pendingDragXRef.current = null;
      pendingBackdropOpacityRef.current = null;
      return;
    }

    if (open) {
      if (skipNextOpenAnimRef.current) {
        skipNextOpenAnimRef.current = false;
        return;
      }
      // Start off-screen and smoothly animate into view on the next frame
      panel.style.transition = 'none';
      panel.style.transform = 'translate3d(-100%, 0, 0)';
      backdrop.style.transition = 'none';
      backdrop.style.opacity = '0';

      openRafRef.current = requestAnimationFrame(() => {
        openRafRef.current = requestAnimationFrame(() => {
          openRafRef.current = null;
          if (!panelRef.current || !backdropRef.current || isDraggingRef.current) return;
          panelRef.current.style.transition = DRAWER_TRANSITION;
          panelRef.current.style.transform = 'translate3d(0px, 0, 0)';
          backdropRef.current.style.transition = BACKDROP_TRANSITION;
          backdropRef.current.style.opacity = '1';
        });
      });
    }
  }, [mounted, open]);

  // Mutual exclusion: if the mobile keyboard opens (via outside input focus or visualViewport shrink), close the sidebar
  useEffect(() => {
    if (!open || typeof window === 'undefined' || typeof document === 'undefined') return;

    let baselineHeight = Math.max(
      window.innerHeight || 0,
      window.visualViewport?.height || 0
    );
    let lastViewportHeight = window.visualViewport?.height || window.innerHeight || 0;

    const handleFocusIn = (e: FocusEvent) => {
      if (
        shouldCloseDrawerOnFocusIn({
          drawerOpen: openRef.current,
          isEditableTarget: isEditableElement(e.target),
          isTargetInsideDrawer: isElementInsideMobileDrawer(e.target),
        })
      ) {
        onOpenChangeRef.current(false);
      }
    };

    const handleViewportResize = () => {
      const nextHeight = window.visualViewport?.height || window.innerHeight || 0;
      if (nextHeight > baselineHeight) {
        baselineHeight = nextHeight;
      }
      const layoutHeight = Math.max(window.innerHeight || 0, baselineHeight);
      if (
        shouldCloseDrawerOnKeyboardResize({
          drawerOpen: openRef.current,
          prevViewportHeight: lastViewportHeight,
          nextViewportHeight: nextHeight,
          layoutHeight,
          isFocusInsideDrawer: isElementInsideMobileDrawer(document.activeElement),
        })
      ) {
        onOpenChangeRef.current(false);
      }
      lastViewportHeight = nextHeight;
    };

    document.addEventListener('focusin', handleFocusIn, true);
    window.visualViewport?.addEventListener('resize', handleViewportResize);

    return () => {
      document.removeEventListener('focusin', handleFocusIn, true);
      window.visualViewport?.removeEventListener('resize', handleViewportResize);
    };
  }, [open]);

  // Global touch swipe listeners on the workspace container (mobile/tablet < 1024px)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let activeTouchId: number | null = null;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastTime = 0;
    let velocityPxPerMs = 0;
    let axis: DrawerGestureAxis = 'undecided';
    let wasOpenAtStart = false;
    let drawerWidth = getDrawerWidthPx(window.innerWidth);

    const findTouch = (list: TouchList): Touch | null => {
      if (activeTouchId === null) return null;
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].identifier === activeTouchId) {
          return list[i];
        }
      }
      return null;
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        activeTouchId = null;
        return;
      }
      const isOpen = openRef.current;
      if (shouldIgnoreSwipeStart(e.target, container, isOpen)) {
        activeTouchId = null;
        return;
      }

      const touch = e.touches[0];
      activeTouchId = touch.identifier;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastTime = performance.now();
      velocityPxPerMs = 0;
      axis = 'undecided';
      wasOpenAtStart = isOpen;
      drawerWidth = getDrawerWidthPx(window.innerWidth);
    };

    const handleTouchMove = (e: TouchEvent) => {
      const touch = findTouch(e.touches);
      if (!touch) return;

      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (axis === 'undecided') {
        axis = resolveGestureAxis(dx, dy, wasOpenAtStart);
        if (axis === 'vertical' || axis === 'ignore') {
          activeTouchId = null;
          return;
        }
        if (axis === 'undecided') {
          return;
        }

        // Lock onto horizontal drawer swipe
        clearTimers();
        isDraggingRef.current = true;
        if (!wasOpenAtStart) {
          // Dismiss active chat keyboard the moment the user slides the sidebar into view
          dismissKeyboardOutsideDrawer();
        }
        const translateX = computeDrawerTranslateX(wasOpenAtStart, dx, drawerWidth);
        const progress = computeBackdropProgress(translateX, drawerWidth);

        if (!panelRef.current) {
          pendingDragXRef.current = translateX;
          pendingBackdropOpacityRef.current = progress;
          setMounted(true);
        }
      }

      if (axis !== 'drawer') return;

      // Prevent horizontal browser bounce / accidental scroll while sliding drawer
      if (e.cancelable) {
        e.preventDefault();
      }

      const now = performance.now();
      const dt = now - lastTime;
      if (dt > 0) {
        const instantVel = (touch.clientX - lastX) / dt;
        velocityPxPerMs = velocityPxPerMs * 0.35 + instantVel * 0.65;
      }
      lastX = touch.clientX;
      lastTime = now;

      const translateX = computeDrawerTranslateX(wasOpenAtStart, dx, drawerWidth);
      const progress = computeBackdropProgress(translateX, drawerWidth);

      if (panelRef.current && backdropRef.current) {
        panelRef.current.style.transition = 'none';
        panelRef.current.style.transform = `translate3d(${translateX}px, 0, 0)`;
        backdropRef.current.style.transition = 'none';
        backdropRef.current.style.opacity = String(progress);
      } else {
        pendingDragXRef.current = translateX;
        pendingBackdropOpacityRef.current = progress;
      }
    };

    const finishGesture = (clientX: number, cancelled: boolean) => {
      if (axis !== 'drawer') {
        activeTouchId = null;
        return;
      }

      const dx = clientX - startX;
      const shouldOpen = cancelled
        ? wasOpenAtStart
        : shouldDrawerEndOpen({
            wasOpen: wasOpenAtStart,
            dx,
            velocityPxPerMs,
            drawerWidth,
          });

      isDraggingRef.current = false;
      activeTouchId = null;
      axis = 'undecided';
      pendingDragXRef.current = null;
      pendingBackdropOpacityRef.current = null;

      const panel = panelRef.current;
      const backdrop = backdropRef.current;

      if (panel && backdrop) {
        panel.style.transition = DRAWER_TRANSITION;
        panel.style.transform = shouldOpen
          ? 'translate3d(0px, 0, 0)'
          : 'translate3d(-100%, 0, 0)';
        backdrop.style.transition = BACKDROP_TRANSITION;
        backdrop.style.opacity = shouldOpen ? '1' : '0';
        if (shouldOpen && !openRef.current) {
          skipNextOpenAnimRef.current = true;
        }
      }

      if (shouldOpen !== openRef.current) {
        onOpenChangeRef.current(shouldOpen);
      }

      if (!shouldOpen) {
        clearTimers();
        if (!panel) {
          setMounted(false);
        } else {
          closeTimerRef.current = window.setTimeout(() => {
            closeTimerRef.current = null;
            if (!openRef.current && !isDraggingRef.current) {
              setMounted(false);
            }
          }, TRANSITION_MS + 20);
        }
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      const touch = findTouch(e.changedTouches);
      if (!touch) return;
      finishGesture(touch.clientX, false);
    };

    const handleTouchCancel = (e: TouchEvent) => {
      const touch = findTouch(e.changedTouches);
      finishGesture(touch ? touch.clientX : lastX, true);
    };

    container.addEventListener('touchstart', handleTouchStart, { passive: true });
    container.addEventListener('touchmove', handleTouchMove, { passive: false });
    container.addEventListener('touchend', handleTouchEnd, { passive: true });
    container.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    return () => {
      clearTimers();
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('touchend', handleTouchEnd);
      container.removeEventListener('touchcancel', handleTouchCancel);
    };
  }, [containerRef]);

  if (!mounted) {
    return null;
  }

  return (
    <div
      data-testid="mobile-drawer-root"
      role="dialog"
      aria-modal="true"
      aria-label="Navigation menu"
      className="fixed inset-0 h-full w-full z-50 lg:hidden flex touch-pan-y"
    >
      <button
        ref={backdropRef}
        type="button"
        aria-label="Close menu backdrop"
        onClick={() => onOpenChange(false)}
        style={{ opacity: 0, willChange: 'opacity' }}
        className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
      />
      <div
        ref={panelRef}
        data-testid="mobile-drawer-panel"
        style={{ transform: 'translate3d(-100%, 0, 0)', willChange: 'transform' }}
        className="relative z-10 w-[70vw] max-w-[274px] h-full min-h-full bg-white dark:bg-[#171717] shadow-[4px_0_24px_rgba(0,0,0,0.08)] flex flex-col"
      >
        {children}
      </div>
    </div>
  );
}
