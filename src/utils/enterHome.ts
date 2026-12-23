import type { OpeningHandoff } from '../mic-opening/mountOpening';

let activeTransition: Promise<void> | null = null;

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const id = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(id);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/**
 * Phase 2: Welcome -> Home cinematic handoff transition (~1.85s total).
 * - 0.00s - 0.32s: Block duplicate clicks, gently shrink & collapse Welcome into pure black.
 * - 0.32s - 0.42s: 100ms black hold; dismiss opening overlay, stack real 5 Home cards in close-up at viewport center.
 * - 0.42s - 1.08s: Open mask from center onto close-up cards, fan out inner pair then outer pair around center Image card.
 * - 1.08s - 1.85s: Smoothly pull camera back to exact real Home position while fading in title, dock, sidebar & mode button.
 * - Finally: Always remove overlay, restore styles, focus Home, and release re-entrancy lock.
 */
export function enterHome(stage: OpeningHandoff): Promise<void> {
  if (activeTransition) {
    return activeTransition;
  }

  const run = async (): Promise<void> => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const homeRoot = document.querySelector<HTMLElement>('[data-mic-home-root]');
    const camera = document.querySelector<HTMLElement>('[data-mic-deck-camera]');
    const deckStage = document.querySelector<HTMLElement>('[data-mic-deck-stage]');
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>('[data-mic-deck-card]')
    ).sort(
      (a, b) =>
        Number(a.getAttribute('data-mic-deck-card')) -
        Number(b.getAttribute('data-mic-deck-card'))
    );

    // Reduced motion or Home not currently mounted -> enter directly without black hold
    if (
      prefersReducedMotion ||
      !homeRoot ||
      !camera ||
      !deckStage ||
      cards.length !== 5
    ) {
      stage.dismiss();
      return;
    }

    const abortCtrl = new AbortController();
    let resizedDuringTransition = false;
    const onResize = () => {
      resizedDuringTransition = true;
    };
    window.addEventListener('resize', onResize, { passive: true });

    // Create top-level fixed transition mask above mic-opening host (2147483550)
    const overlay = document.createElement('div');
    overlay.setAttribute('data-mic-home-transition', '');
    overlay.setAttribute('aria-hidden', 'true');
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2147483560',
      pointerEvents: 'auto',
      overflow: 'hidden',
      background: 'transparent',
    });

    const leftShutter = document.createElement('div');
    const rightShutter = document.createElement('div');
    const blackout = document.createElement('div');

    const shutterBase: Partial<CSSStyleDeclaration> = {
      position: 'absolute',
      top: '0',
      bottom: '0',
      width: '52%',
      background: '#060912',
      willChange: 'transform',
    };
    Object.assign(leftShutter.style, shutterBase, {
      left: '0',
      transform: 'translate3d(-102%, 0, 0)',
    });
    Object.assign(rightShutter.style, shutterBase, {
      right: '0',
      transform: 'translate3d(102%, 0, 0)',
    });
    Object.assign(blackout.style, {
      position: 'absolute',
      inset: '0',
      background: '#060912',
      opacity: '0',
      willChange: 'opacity',
    });

    overlay.append(leftShutter, rightShutter, blackout);
    document.body.appendChild(overlay);

    const sidebar = homeRoot.querySelector<HTMLElement>('.mic-home-sidebar');
    const homeCenter = homeRoot.querySelector<HTMLElement>('.mic-home-center');
    const deckWrap = homeRoot.querySelector<HTMLElement>('.mic-deck-wrap');
    const fadeNodes = Array.from(
      homeRoot.querySelectorAll<HTMLElement>('[data-mic-home-fade]')
    );

    // Capture real card CSS variables before mutating
    const savedCardVars = cards.map((card) => ({
      x: card.style.getPropertyValue('--x'),
      y: card.style.getPropertyValue('--y'),
      angle: card.style.getPropertyValue('--angle'),
      z: card.style.getPropertyValue('--z'),
    }));

    const prevHostTransition = stage.host.style.transition;
    const prevHostTransform = stage.host.style.transform;
    const prevHostOpacity = stage.host.style.opacity;
    const prevHomePointerEvents = homeRoot.style.pointerEvents;

    try {
      homeRoot.style.pointerEvents = 'none';
      document.documentElement.setAttribute('data-mic-entering-home', '1');

      // Force initial layout before starting Phase A
      void overlay.getBoundingClientRect();

      // ── Phase A (0 – 320ms): Collapse Welcome inward & close to pure black ──
      stage.host.style.transition =
        'transform 300ms cubic-bezier(0.4, 0, 0.2, 1), opacity 280ms ease';
      stage.host.style.transformOrigin = '50% 50%';
      stage.host.style.transform = 'scale(0.92)';
      stage.host.style.opacity = '0.08';

      leftShutter.style.transition =
        'transform 310ms cubic-bezier(0.32, 0.04, 0.2, 1)';
      rightShutter.style.transition =
        'transform 310ms cubic-bezier(0.32, 0.04, 0.2, 1)';
      blackout.style.transition = 'opacity 280ms ease';

      leftShutter.style.transform = 'translate3d(0, 0, 0)';
      rightShutter.style.transform = 'translate3d(0, 0, 0)';
      blackout.style.opacity = '1';

      await wait(320, abortCtrl.signal);

      // ── Phase B (320 – 420ms): Pure black hold (~100ms) ──
      // Screen is now 100% covered in black: safely dismiss Welcome layer
      stage.dismiss();

      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;

      // Capture final resting sidebar width & final deck scale BEFORE switching sidebar to GPU overlay
      const shouldSlideInSidebar = Boolean(
        sidebar &&
          !sidebar.classList.contains('is-collapsed') &&
          !sidebar.classList.contains('is-overlay')
      );
      const sidebarW =
        shouldSlideInSidebar && sidebar
          ? sidebar.getBoundingClientRect().width
          : 0;
      const finalDeckSc =
        parseFloat(deckWrap?.style.getPropertyValue('--sc') || '') || 1;
      const fullScreenDeckSc =
        vw <= 700
          ? finalDeckSc
          : Math.max(
              0.24,
              Math.min((vw - 44) / 1015, Math.min(vh / 852, 1.15))
            );
      const fullScaleRatio =
        shouldSlideInSidebar && finalDeckSc > 0
          ? clamp(fullScreenDeckSc / finalDeckSc, 1, 1.35)
          : 1;

      // Take sidebar out of flow via GPU overlay so full-screen gradient/waves cover 100% width
      // with ZERO layout reflow or ResizeObserver stutter during slide-in!
      if (sidebar && shouldSlideInSidebar) {
        sidebar.style.transition = 'none';
        sidebar.style.position = 'absolute';
        sidebar.style.left = '0';
        sidebar.style.top = '0';
        sidebar.style.bottom = '0';
        sidebar.style.transform = 'translate3d(-100%, 0, 0)';
        sidebar.style.willChange = 'transform';
      }
      if (homeCenter && shouldSlideInSidebar) {
        homeCenter.style.transition = 'none';
        homeCenter.style.transform = 'translate3d(0px, 0px, 0px)';
        homeCenter.style.willChange = 'transform';
      }

      // Measure real position of the card deck stage on the full-screen Home DOM
      const stageRect = deckStage.getBoundingClientRect();
      const dx = vw / 2 - stageRect.left;
      const dy = vh / 2 - stageRect.top;

      // Compute close-up camera scale (1.45 - 1.72 on desktop, safe on narrow screens)
      const closeScale =
        vw <= 700
          ? clamp(1.38, 1.28, 1.48)
          : clamp(Math.min(vw / 860, vh / 560), 1.46, 1.72);

      // Hide surrounding Home chrome so only close-up cards appear first
      for (const node of fadeNodes) {
        node.style.transition = 'none';
        node.style.opacity = '0';
        node.style.transform = 'translate3d(0, 12px, 0)';
      }

      // Position camera at viewport center in close-up without animation
      camera.style.transition = 'none';
      camera.style.transformOrigin = '50% 50%';
      camera.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${closeScale.toFixed(4)})`;

      // Stack all 5 real cards tightly like a held poker deck behind center Image card (#2)
      // Keep default transform-origin so clearing styles in finally causes ZERO 1-frame snap!
      cards.forEach((card, i) => {
        card.style.transition = 'none';
        card.style.opacity = '1';
        card.style.setProperty('--x', '0px');
        card.style.setProperty('--y', '0px');
        card.style.setProperty('--angle', '0deg');
        card.style.setProperty('--z', String(i === 2 ? 6 : 5 - Math.abs(i - 2)));
      });

      // Commit initial stacked layout
      void camera.getBoundingClientRect();
      await wait(100, abortCtrl.signal);

      // ── Phase C (420 – 1080ms): Open from center + silky poker-hand fan-out ──
      blackout.style.transition = 'opacity 260ms ease';
      blackout.style.opacity = '0';
      leftShutter.style.transition =
        'transform 380ms cubic-bezier(0.22, 0.85, 0.25, 1)';
      rightShutter.style.transition =
        'transform 380ms cubic-bezier(0.22, 0.85, 0.25, 1)';
      leftShutter.style.transform = 'translate3d(-104%, 0, 0)';
      rightShutter.style.transform = 'translate3d(104%, 0, 0)';

      await nextFrame();

      // Smooth poker-hand fan-out from behind the center card in one fluid sweeping motion
      const dealEase = 'transform 680ms cubic-bezier(0.16, 1, 0.3, 1)';
      const applyCardTarget = (idx: number) => {
        const card = cards[idx];
        const target = savedCardVars[idx];
        if (!card || !target) return;
        card.style.transition = dealEase;
        card.style.setProperty('--x', target.x || '0px');
        card.style.setProperty('--y', target.y || '0px');
        card.style.setProperty('--angle', target.angle || '0deg');
        card.style.setProperty('--z', target.z || '1');
      };

      await wait(70, abortCtrl.signal);
      applyCardTarget(2);
      applyCardTarget(1);
      applyCardTarget(3);

      // Outer pair glides out 45ms later for a natural overlapping poker-fan sweep
      await wait(45, abortCtrl.signal);
      applyCardTarget(0);
      applyCardTarget(4);

      await wait(500, abortCtrl.signal);

      // ── Phase D: Pull camera back to full-screen Home position & reveal chrome ──
      camera.style.transition =
        'transform 680ms cubic-bezier(0.22, 0.84, 0.28, 1)';
      camera.style.transform = `translate3d(0px, 0px, 0px) scale(${fullScaleRatio.toFixed(4)})`;

      await wait(140, abortCtrl.signal);

      const chromeEase =
        'opacity 420ms cubic-bezier(0.22, 0.8, 0.26, 1), transform 460ms cubic-bezier(0.22, 0.8, 0.26, 1)';

      fadeNodes.forEach((node, idx) => {
        window.setTimeout(() => {
          node.style.transition = chromeEase;
          node.style.opacity = '1';
          node.style.transform = 'translate3d(0, 0, 0)';
        }, idx * 65);
      });

      await wait(540, abortCtrl.signal);

      // ── Phase E: Pure-GPU sidebar slide-in + simultaneous rightward push & smooth card scale-down ──
      if (sidebar && shouldSlideInSidebar) {
        const slideEase = 'transform 480ms cubic-bezier(0.22, 0.85, 0.28, 1)';
        sidebar.style.transition = slideEase;
        sidebar.style.transform = 'translate3d(0, 0, 0)';

        if (homeCenter) {
          homeCenter.style.transition = slideEase;
          homeCenter.style.transform = `translate3d(${(sidebarW / 2).toFixed(1)}px, 0px, 0px)`;
        }

        // Smoothly scale the 5 cards from full-screen size to final resting size DURING the rightward glide
        camera.style.transition = slideEase;
        camera.style.transform = 'translate3d(0px, 0px, 0px) scale(1)';

        await wait(500, abortCtrl.signal);
      }
    } catch (err) {
      console.warn('enterHome transition fallback:', err);
      stage.dismiss();
    } finally {
      abortCtrl.abort();
      window.removeEventListener('resize', onResize);
      document.documentElement.removeAttribute('data-mic-entering-home');

      // Always remove transition overlay
      overlay.remove();

      // Restore opening host styles if still attached
      stage.host.style.transition = prevHostTransition;
      stage.host.style.transform = prevHostTransform;
      stage.host.style.opacity = prevHostOpacity;

      // Clean up all temporary inline transforms/transitions on real Home DOM
      homeRoot.style.pointerEvents = prevHomePointerEvents;
      camera.style.transition = '';
      camera.style.transform = '';
      camera.style.transformOrigin = '';

      if (homeCenter) {
        homeCenter.style.transition = '';
        homeCenter.style.transform = '';
        homeCenter.style.willChange = '';
      }

      cards.forEach((card, idx) => {
        card.style.transition = '';
        card.style.opacity = '';
        const target = savedCardVars[idx];
        if (target) {
          if (target.x) card.style.setProperty('--x', target.x);
          if (target.y) card.style.setProperty('--y', target.y);
          if (target.angle) card.style.setProperty('--angle', target.angle);
          if (target.z) card.style.setProperty('--z', target.z);
        }
      });

      if (sidebar) {
        sidebar.style.transition = '';
        sidebar.style.position = '';
        sidebar.style.left = '';
        sidebar.style.top = '';
        sidebar.style.bottom = '';
        sidebar.style.marginLeft = '';
        sidebar.style.opacity = '';
        sidebar.style.transform = '';
        sidebar.style.willChange = '';
      }
      for (const node of fadeNodes) {
        node.style.transition = '';
        node.style.opacity = '';
        node.style.transform = '';
      }

      // Re-fit deck if viewport resized mid-transition
      if (resizedDuringTransition) {
        window.dispatchEvent(new Event('resize'));
      }

      // Restore keyboard focus to Home primary action without scroll jump
      const primaryImport = homeRoot.querySelector<HTMLElement>(
        '[data-testid="home-import-pill"]'
      );
      primaryImport?.focus({ preventScroll: true });
    }
  };

  activeTransition = run().finally(() => {
    activeTransition = null;
  });

  return activeTransition;
}
