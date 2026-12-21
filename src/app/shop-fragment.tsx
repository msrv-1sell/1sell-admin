'use client';

import { useEffect } from 'react';

export function ShopFragment() {
  useEffect(() => {
    const root = document.getElementById('shop-workspace');
    if (!root) return;
    const menu = root.querySelector<HTMLElement>('.shop-menu');
    const toggle = root.querySelector<HTMLButtonElement>('.shop-menu-toggle');
    const nav = root.querySelector<HTMLElement>('#shop-navigation');
    const current = toggle?.querySelector('strong');
    let moveFocus = false;
    function setMenu(expanded: boolean) {
      menu?.toggleAttribute('data-expanded', expanded);
      toggle?.setAttribute('aria-expanded', String(expanded));
    }
    function select(focus = false) {
      const target = document.getElementById(location.hash.slice(1) || root?.dataset.initialScreen || '');
      const panel = target?.closest<HTMLElement>('.shop-area');
      root?.querySelector('[data-shop-open]')?.removeAttribute('data-shop-open');
      if (panel && root?.contains(panel)) {
        panel.dataset.shopOpen = '';
        const details = target?.closest('details');
        if (details) details.open = true;
        if (target?.id === 'new-product') target.focus({ preventScroll: true });
      }
      const id = panel?.id || panel?.querySelector('section[id]')?.id || 'overview';
      root?.querySelectorAll<HTMLAnchorElement>('.shop-navigation a[href^="#"]').forEach(link => {
        if (link.hash === '#' + id) {
          link.setAttribute('aria-current', 'location');
          if (current) current.textContent = link.textContent;
        } else link.removeAttribute('aria-current');
      });
      if (focus && moveFocus) {
        moveFocus = false;
        const heading = (panel ?? root?.querySelector('#overview'))?.querySelector('h2');
        heading?.setAttribute('tabindex', '-1');
        window.requestAnimationFrame(() => heading?.focus({ preventScroll: true }));
      }
    }
    const toggleMenu = () => setMenu(!menu?.hasAttribute('data-expanded'));
    const onChoose = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest('a');
      if (!link || !menu?.hasAttribute('data-expanded')) return;
      moveFocus = !!toggle?.offsetWidth && link.getAttribute('href')?.startsWith('#') === true;
      setMenu(false);
      if (moveFocus) {
        event.preventDefault();
        if (location.hash === link.hash) select(true);
        else location.hash = link.hash;
      }
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && menu?.hasAttribute('data-expanded') && toggle?.offsetWidth) {
        setMenu(false);
        toggle.focus();
      }
    };
    menu?.setAttribute('data-shop-ready', '');
    select();
    const hashChanged = () => select(true);
    const historyChanged = () => select();
    toggle?.addEventListener('click', toggleMenu);
    nav?.addEventListener('click', onChoose);
    menu?.addEventListener('keydown', onEscape);
    window.addEventListener('hashchange', hashChanged);
    window.addEventListener('popstate', historyChanged);
    return () => {
      window.removeEventListener('hashchange', hashChanged);
      window.removeEventListener('popstate', historyChanged);
      toggle?.removeEventListener('click', toggleMenu);
      nav?.removeEventListener('click', onChoose);
      menu?.removeEventListener('keydown', onEscape);
    };
  }, []);
  return null;
}
