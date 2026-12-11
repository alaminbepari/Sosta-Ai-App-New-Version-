import type { Transition, Variants } from 'motion/react';

/**
 * Shared 0.3s smooth motion system across all pages, routes, modals, drawers, and popovers.
 * Animates strictly GPU compositor properties (`opacity`, `transform`) for silky 60fps transitions.
 */
export const SMOOTH_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const PAGE_TRANSITION_DURATION = 0.3;
export const OVERLAY_TRANSITION_DURATION = 0.3;
export const MICRO_TRANSITION_DURATION = 0.18;

export const pageTransition: Transition = {
  duration: PAGE_TRANSITION_DURATION,
  ease: SMOOTH_EASE,
};

export const overlayTransition: Transition = {
  duration: OVERLAY_TRANSITION_DURATION,
  ease: SMOOTH_EASE,
};

export const microTransition: Transition = {
  duration: MICRO_TRANSITION_DURATION,
  ease: SMOOTH_EASE,
};

export const NATIVE_SPRING: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 34,
  mass: 0.78,
};

export const pageRouteVariants: Variants = {
  initial: {
    opacity: 0,
    y: 8,
    scale: 0.992,
  },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: pageTransition,
  },
  exit: {
    opacity: 0,
    y: -6,
    scale: 0.996,
    transition: pageTransition,
  },
};

export const modalBackdropVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: overlayTransition },
  exit: { opacity: 0, transition: overlayTransition },
};

export const modalDialogVariants: Variants = {
  initial: { opacity: 0, scale: 0.96, y: 12 },
  animate: { opacity: 1, scale: 1, y: 0, transition: overlayTransition },
  exit: { opacity: 0, scale: 0.96, y: 8, transition: overlayTransition },
};

export const drawerSlideVariants: Variants = {
  initial: { x: '-100%', opacity: 0.7 },
  animate: { x: 0, opacity: 1, transition: overlayTransition },
  exit: { x: '-100%', opacity: 0.7, transition: overlayTransition },
};

export const voiceOverlayVariants: Variants = {
  initial: { opacity: 0, scale: 0.985 },
  animate: { opacity: 1, scale: 1, transition: overlayTransition },
  exit: { opacity: 0, scale: 0.985, transition: overlayTransition },
};

export const popoverVariants: Variants = {
  initial: { opacity: 0, scale: 0.96, y: 6 },
  animate: { opacity: 1, scale: 1, y: 0, transition: microTransition },
  exit: { opacity: 0, scale: 0.96, y: 6, transition: microTransition },
};

export const authStepVariants: Variants = {
  initial: { opacity: 0, x: 10 },
  animate: { opacity: 1, x: 0, transition: { duration: 0.24, ease: SMOOTH_EASE } },
  exit: { opacity: 0, x: -10, transition: { duration: 0.2, ease: SMOOTH_EASE } },
};

export const messageItemVariants: Variants = {
  initial: { opacity: 0, y: 8, scale: 0.988 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.24, ease: SMOOTH_EASE } },
};

export const nativeTabPanelVariants: Variants = {
  initial: { opacity: 0, y: 6, scale: 0.994 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.22, ease: SMOOTH_EASE },
  },
  exit: {
    opacity: 0,
    y: -4,
    scale: 0.996,
    transition: { duration: 0.16, ease: SMOOTH_EASE },
  },
};

export const dropdownMenuVariants: Variants = {
  initial: { opacity: 0, scale: 0.96, y: -6 },
  animate: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: 0.26, ease: SMOOTH_EASE },
  },
  exit: {
    opacity: 0,
    scale: 0.96,
    y: -6,
    transition: { duration: 0.2, ease: SMOOTH_EASE },
  },
};

export const bottomSheetVariants: Variants = {
  initial: { opacity: 0, y: 40, scale: 0.98 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: NATIVE_SPRING,
  },
  exit: {
    opacity: 0,
    y: 36,
    scale: 0.985,
    transition: { duration: 0.22, ease: SMOOTH_EASE },
  },
};

export const staggerContainerVariants: Variants = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: {
      staggerChildren: 0.032,
      delayChildren: 0.02,
    },
  },
};

export const staggerItemVariants: Variants = {
  initial: { opacity: 0, y: 10, scale: 0.986 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.24, ease: SMOOTH_EASE },
  },
};

export const composerActionVariants: Variants = {
  initial: { opacity: 0, scale: 0.82 },
  animate: {
    opacity: 1,
    scale: 1,
    transition: { duration: 0.16, ease: SMOOTH_EASE },
  },
  exit: {
    opacity: 0,
    scale: 0.82,
    transition: { duration: 0.12, ease: SMOOTH_EASE },
  },
};

export const expandCollapseVariants: Variants = {
  initial: { opacity: 0, height: 0, overflow: 'hidden' },
  animate: {
    opacity: 1,
    height: 'auto',
    overflow: 'hidden',
    transition: {
      height: { duration: 0.22, ease: SMOOTH_EASE },
      opacity: { duration: 0.18, ease: SMOOTH_EASE },
    },
  },
  exit: {
    opacity: 0,
    height: 0,
    overflow: 'hidden',
    transition: {
      height: { duration: 0.18, ease: SMOOTH_EASE },
      opacity: { duration: 0.12, ease: SMOOTH_EASE },
    },
  },
};

export const canvasSplitVariants: Variants = {
  initial: { opacity: 0, x: 18 },
  animate: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.24, ease: SMOOTH_EASE },
  },
  exit: {
    opacity: 0,
    x: 18,
    transition: { duration: 0.16, ease: SMOOTH_EASE },
  },
};


