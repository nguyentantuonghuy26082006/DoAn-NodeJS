/* Enhance the existing select without replacing the order update API. */
(() => {
  'use strict';
  let active = null;
  const enhancedMap = new Map();

  function closeMenu(restoreFocus = false) {
    if (!active) return;
    const { menu, trigger } = active;
    active = null;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && trigger.isConnected) trigger.focus();
  }

  function destroy(selectOrId) {
    const selectId = typeof selectOrId === 'string'
      ? selectOrId
      : (selectOrId && selectOrId.id ? selectOrId.id : '');
    if (!selectId) return;
    if (active && active.selectId === selectId) {
      closeMenu(false);
    }
    const entry = enhancedMap.get(selectId);
    if (entry) {
      try { entry.observer.disconnect(); } catch (_) {}
      entry.menu?.remove();
      entry.trigger?.remove();
      enhancedMap.delete(selectId);
    }
    document.getElementById(`${selectId}-menu`)?.remove();
    document.getElementById(`${selectId}-trigger`)?.remove();
  }

  function positionMenu() {
    if (!active) return;
    const { menu, trigger } = active;
    if (!trigger.getClientRects().length) { closeMenu(); return; }
    const rect = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const leftEdge = viewport ? viewport.offsetLeft : 0;
    const topEdge = viewport ? viewport.offsetTop : 0;
    const width = viewport ? viewport.width : window.innerWidth;
    const height = viewport ? viewport.height : window.innerHeight;
    const below = topEdge + height - rect.bottom - 14;
    const above = rect.top - topEdge - 14;
    const openAbove = below < menu.scrollHeight && above > below;
    menu.style.maxHeight = `${Math.max(48, openAbove ? above : below)}px`;
    menu.style.left = `${Math.max(leftEdge + 8, Math.min(rect.left, leftEdge + width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${openAbove ? Math.max(topEdge + 8, rect.top - menu.offsetHeight - 6) : rect.bottom + 6}px`;
  }

  function enhance(select) {
    if (!select) return;
    if (select.id && enhancedMap.has(select.id)) {
      destroy(select.id);
    } else if (select.classList.contains('order-status-native')) {
      return;
    }
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'order-status-trigger';
    trigger.id = `${select.id}-trigger`;
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.innerHTML = '<span class="order-status-dot" aria-hidden="true"></span><span class="order-status-label"></span><svg class="order-status-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    // Append to body so table overflow cannot clip the menu.
    const menu = document.createElement('div');
    menu.className = 'order-status-menu';
    menu.id = `${select.id}-menu`;
    menu.hidden = true;
    const title = document.createElement('div');
    title.className = 'order-status-menu-title';
    title.textContent = 'Cập nhật trạng thái';
    menu.append(title);
    const list = document.createElement('div');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', select.getAttribute('aria-label') || 'Trạng thái đơn hàng');
    menu.append(list);
    trigger.setAttribute('aria-controls', menu.id);

    const options = Array.from(select.options).map(option => {
      const item = document.createElement('div');
      item.className = 'order-status-option';
      item.setAttribute('role', 'option');
      item.tabIndex = -1;
      item.dataset.status = option.value;
      const dot = document.createElement('span');
      dot.className = 'order-status-dot';
      dot.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = option.textContent.trim();
      const check = document.createElement('span');
      check.className = 'order-status-check';
      check.textContent = '✓';
      check.setAttribute('aria-hidden', 'true');
      item.append(dot, label, check);
      item.addEventListener('click', () => {
        if (option.disabled) return;
        closeMenu(true);
        if (select.disabled || select.value === option.value) return;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        sync();
      });
      list.append(item);
      return item;
    });

    function sync() {
      const label = select.selectedOptions[0]?.textContent.trim() || 'Chọn trạng thái';
      trigger.querySelector('.order-status-label').textContent = label;
      trigger.dataset.status = select.value;
      trigger.disabled = select.disabled;
      trigger.setAttribute('aria-label', `${select.getAttribute('aria-label') || 'Trạng thái đơn hàng'}: ${label}`);
      trigger.setAttribute('aria-busy', String(select.disabled));
      options.forEach((item, idx) => {
        const opt = select.options[idx];
        const isDisabled = Boolean(opt && opt.disabled);
        item.setAttribute('aria-selected', String(item.dataset.status === select.value));
        item.classList.toggle('is-disabled', isDisabled);
        if (isDisabled) {
          item.setAttribute('aria-disabled', 'true');
          item.title = 'Chỉ được chuyển theo đúng trình tự trạng thái';
        } else {
          item.removeAttribute('aria-disabled');
          item.removeAttribute('title');
        }
      });
    }

    function openMenu(focus = true) {
      if (select.disabled) return;
      closeMenu();
      sync();
      active = { menu, trigger, selectId: select.id || '' };
      menu.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      positionMenu();
      if (focus) {
        const firstFocus = options.find(item => !item.classList.contains('is-disabled') && item.dataset.status === select.value)
          || options.find(item => !item.classList.contains('is-disabled'))
          || options[0];
        firstFocus?.focus({ preventScroll: true });
      }
    }

    trigger.addEventListener('click', () => {
      if (active?.trigger === trigger) closeMenu();
      else openMenu();
    });
    trigger.addEventListener('keydown', event => {
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        openMenu();
        const enabledOptions = options.filter(item => !item.classList.contains('is-disabled'));
        if (!enabledOptions.length) return;
        if (event.key === 'Home') enabledOptions[0].focus({ preventScroll: true });
        if (event.key === 'End') enabledOptions.at(-1).focus({ preventScroll: true });
      }
    });
    menu.addEventListener('keydown', event => {
      const enabledOptions = options.filter(item => !item.classList.contains('is-disabled'));
      if (!enabledOptions.length) return;
      const index = enabledOptions.indexOf(document.activeElement);
      let next = index;
      if (event.key === 'ArrowDown') next = (index + 1) % enabledOptions.length;
      else if (event.key === 'ArrowUp') next = (index - 1 + enabledOptions.length) % enabledOptions.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = enabledOptions.length - 1;
      else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (index >= 0) enabledOptions[index]?.click();
        return;
      } else if (event.key === 'Tab') {
        closeMenu(true);
        return;
      } else return;
      event.preventDefault();
      enabledOptions[next].focus({ preventScroll: true });
    });
    select.after(trigger);
    document.body.append(menu);
    select.classList.add('order-status-native');
    select.hidden = true;
    select.addEventListener('change', sync);
    const observer = new MutationObserver(sync);
    observer.observe(select, { attributes: true, attributeFilter: ['data-status', 'disabled'], subtree: true });
    if (select.id) {
      enhancedMap.set(select.id, { select, trigger, menu, observer, sync });
    }
    sync();
  }

  document.addEventListener('pointerdown', event => {
    if (active && !active.menu.contains(event.target) && !active.trigger.contains(event.target)) closeMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeMenu(true);
    }
  }, true);
  document.addEventListener('focusin', event => {
    if (active && !active.menu.contains(event.target) && event.target !== active.trigger) closeMenu();
  });
  window.addEventListener('resize', positionMenu);
  window.addEventListener('scroll', positionMenu, true);
  window.visualViewport?.addEventListener('resize', positionMenu);
  window.visualViewport?.addEventListener('scroll', positionMenu);
  window.enhanceOrderStatusSelect = enhance;
  window.destroyOrderStatusSelect = destroy;
  window.syncOrderStatusSelect = (selectOrId) => {
    const selectId = typeof selectOrId === 'string'
      ? selectOrId
      : (selectOrId && selectOrId.id ? selectOrId.id : '');
    if (!selectId) return;
    const entry = enhancedMap.get(selectId);
    if (entry && typeof entry.sync === 'function') entry.sync();
  };
  const init = () => document.querySelectorAll('.orders-clean-table .status-select-pill').forEach(enhance);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
