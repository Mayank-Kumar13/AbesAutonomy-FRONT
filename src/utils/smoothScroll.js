/**
 * Lightweight momentum wheel smoothing for desktop browsers.
 * Preserves native scrolling for touch, reduced-motion users, nested scroll areas,
 * modals, form inputs, and full-screen PDF reader views.
 */
export function initSmoothWheelScroll() {
  if (typeof window === 'undefined') return () => {};

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarsePointer = window.matchMedia('(pointer: coarse)');

  let currentY = window.scrollY || 0;
  let targetY = currentY;
  let rafId = 0;
  let lastTime = 0;
  let lastDrivenY = null;

  const getMaxScroll = () =>
    Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

  const syncFromWindow = () => {
    const actualY = window.scrollY || 0;
    // Ignore asynchronous scroll events triggered by our own RAF scrollTo calls
    if (lastDrivenY !== null && Math.abs(actualY - lastDrivenY) <= 2) {
      return;
    }
    lastDrivenY = null;
    currentY = actualY;
    targetY = actualY;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
      lastTime = 0;
    }
  };

  const hasScrollableAncestor = (startNode, deltaY) => {
    let el = startNode instanceof Element ? startNode : startNode?.parentElement;
    while (el && el !== document.body && el !== document.documentElement) {
      if (
        el.getAttribute('role') === 'dialog' ||
        el.getAttribute('aria-modal') === 'true' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        el.classList?.contains('pdf-preview-root')
      ) {
        return true;
      }

      const style = window.getComputedStyle(el);
      const overflowY = style.overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
        const canScroll = el.scrollHeight > el.clientHeight + 1;
        if (canScroll) {
          const atTop = el.scrollTop <= 0;
          const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
          if ((deltaY < 0 && !atTop) || (deltaY > 0 && !atBottom)) {
            return true;
          }
        }
      }
      el = el.parentElement;
    }
    return false;
  };

  const step = (now) => {
    rafId = 0;
    if (reducedMotion.matches) {
      currentY = targetY;
      lastTime = 0;
      return;
    }

    const dt = lastTime ? Math.min(now - lastTime, 48) : 16;
    lastTime = now;

    const maxScroll = getMaxScroll();
    targetY = Math.max(0, Math.min(maxScroll, targetY));

    const diff = targetY - currentY;
    if (Math.abs(diff) < 0.35) {
      currentY = targetY;
      lastDrivenY = targetY;
      window.scrollTo({ top: targetY, behavior: 'instant' });
      lastTime = 0;
      return;
    }

    const ease = 1 - Math.exp(-dt / 72);
    currentY += diff * ease;

    lastDrivenY = currentY;
    window.scrollTo({ top: currentY, behavior: 'instant' });

    rafId = window.requestAnimationFrame(step);
  };

  const onWheel = (event) => {
    if (
      event.defaultPrevented ||
      reducedMotion.matches ||
      coarsePointer.matches ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
    ) {
      return;
    }

    if (window.location.pathname.toLowerCase() === '/pdfpreview') {
      return;
    }

    let deltaY = event.deltaY;
    if (event.deltaMode === 1) deltaY *= 28;
    else if (event.deltaMode === 2) deltaY *= window.innerHeight * 0.85;

    if (!deltaY) return;
    if (hasScrollableAncestor(event.target, deltaY)) return;

    const maxScroll = getMaxScroll();
    if (maxScroll <= 0) return;

    const base = rafId ? targetY : window.scrollY || 0;
    const nextTarget = Math.max(0, Math.min(maxScroll, base + deltaY));
    if (nextTarget === base && (base <= 0 || base >= maxScroll)) {
      return;
    }

    event.preventDefault();
    if (!rafId) {
      currentY = window.scrollY || 0;
      lastTime = 0;
    }
    targetY = nextTarget;
    if (!rafId) {
      rafId = window.requestAnimationFrame(step);
    }
  };

  const onKeyDown = (event) => {
    if (
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      event.key === 'PageUp' ||
      event.key === 'PageDown' ||
      event.key === 'Home' ||
      event.key === 'End' ||
      event.key === ' '
    ) {
      syncFromWindow();
    }
  };

  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('scroll', syncFromWindow, { passive: true });
  window.addEventListener('resize', syncFromWindow, { passive: true });
  window.addEventListener('keydown', onKeyDown, { passive: true });

  return () => {
    if (rafId) window.cancelAnimationFrame(rafId);
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('scroll', syncFromWindow);
    window.removeEventListener('resize', syncFromWindow);
    window.removeEventListener('keydown', onKeyDown);
  };
}
