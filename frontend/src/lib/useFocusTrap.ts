import { RefObject, useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.closest('[inert]') && el.getAttribute('aria-hidden') !== 'true'
  );
}

export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  options: {
    active: boolean;
    onEscape?: () => void;
    initialFocusRef?: RefObject<HTMLElement | null>;
    returnFocusToRef?: RefObject<HTMLElement | null>;
    trapTab?: boolean;
  }
) {
  const { active, onEscape, initialFocusRef, returnFocusToRef, trapTab = true } = options;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;

    const previousFocused =
      returnFocusToRef?.current ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    const container = containerRef.current;
    if (container) {
      if (initialFocusRef?.current) {
        initialFocusRef.current.focus();
      } else {
        const focusables = getFocusableElements(container);
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          container.focus();
        }
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (onEscapeRef.current) {
          event.stopPropagation();
          onEscapeRef.current();
        }
        return;
      }

      if (!trapTab || event.key !== 'Tab' || !containerRef.current) return;

      const focusables = getFocusableElements(containerRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        containerRef.current.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement as HTMLElement | null;

      if (event.shiftKey) {
        if (
          !current ||
          current === first ||
          current === containerRef.current ||
          !containerRef.current.contains(current)
        ) {
          event.preventDefault();
          last.focus();
        }
      } else if (!current || current === last || !containerRef.current.contains(current)) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocused && previousFocused.isConnected) {
        previousFocused.focus();
      }
    };
  }, [active, containerRef, initialFocusRef, returnFocusToRef, trapTab]);
}
