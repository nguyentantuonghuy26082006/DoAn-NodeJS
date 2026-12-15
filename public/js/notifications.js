(function () {
  'use strict';

  const currentUserId = String(window.__ATELIER_USER_ID__ || '').trim();
  if (!currentUserId) return;

  const POLL_INTERVAL_MS = 30000;

  let isOpen = false;
  let isLoading = false;
  let activeFilter = 'all';
  let items = [];
  let unreadCount = Math.max(0, Number(window.__ATELIER_UNREAD_NOTIF_COUNT__) || 0);
  let pollTimer = null;
  let stoppedPolling = false;
  let isNavigating = false;

  function handleSessionUserMismatch(respUserId) {
    if (!respUserId) return false;
    if (String(respUserId).trim() !== currentUserId) {
      stoppedPolling = true;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      items = [];
      unreadCount = 0;
      setDropdownOpen(false);
      window.location.reload();
      return true;
    }
    return false;
  }

  const els = {
    wrapper: null,
    btn: null,
    badge: null,
    dropdown: null,
    unreadPill: null,
    markAllBtn: null,
    list: null,
    filterBtns: []
  };

  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    const clean = String(url || '').trim();
    if (!clean || !clean.startsWith('/') || clean.startsWith('//')) {
      return '/profile';
    }
    return clean;
  }

  function formatRelativeTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const diffMs = Date.now() - d.getTime();
    const diffSec = Math.max(0, Math.floor(diffMs / 1000));
    if (diffSec < 60) return 'Vừa xong';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} phút trước`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour} giờ trước`;
    const diffDay = Math.floor(diffHour / 24);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (diffDay === 1) return `Hôm qua ${hh}:${mm}`;
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mo}/${d.getFullYear()} ${hh}:${mm}`;
  }

  function getTypeMeta(type) {
    switch (String(type || '')) {
      case 'order_placed':
        return { cls: 'is-placed', icon: 'shopping-bag' };
      case 'order_confirmed':
        return { cls: 'is-confirmed', icon: 'check-circle-2' };
      case 'order_shipping':
        return { cls: 'is-shipping', icon: 'truck' };
      case 'order_completed':
        return { cls: 'is-completed', icon: 'package-check' };
      case 'order_cancelled':
      case 'order_expired':
        return { cls: 'is-cancelled', icon: 'x-circle' };
      case 'payment_confirmed':
        return { cls: 'is-payment', icon: 'badge-check' };
      case 'stock_restocked':
        return { cls: 'is-stock', icon: 'sparkles' };
      case 'return_updated':
        return { cls: 'is-return', icon: 'rotate-ccw' };
      default:
        return { cls: 'is-system', icon: 'bell' };
    }
  }

  function renderIconSvg(type) {
    switch (String(type || '')) {
      case 'order_placed':
        return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="m9 14 2 2 4-4"/></svg>';
      case 'order_confirmed':
        return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';
      case 'order_shipping':
        return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>';
      case 'order_completed':
      case 'payment_confirmed':
        return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>';
      case 'order_cancelled':
      case 'order_expired':
        return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>';
      case 'stock_restocked':
        return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';
      case 'return_updated':
        return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';
      default:
        return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
    }
  }

  function updateBadgeUI() {
    const count = Math.max(0, Number(unreadCount) || 0);
    window.__ATELIER_UNREAD_NOTIF_COUNT__ = count;

    if (els.badge) {
      els.badge.textContent = count > 99 ? '99+' : String(count);
      els.badge.style.display = count > 0 ? 'flex' : 'none';
    }
    if (els.unreadPill) {
      els.unreadPill.textContent = `${count} mới`;
      els.unreadPill.style.display = count > 0 ? 'inline-flex' : 'none';
    }
    if (els.markAllBtn) {
      els.markAllBtn.disabled = count === 0;
    }
  }

  function getFilteredItems() {
    if (activeFilter === 'unread') {
      return items.filter(it => !it.isRead);
    }
    if (activeFilter === 'order') {
      return items.filter(it => it.category === 'order' || it.category === 'return');
    }
    if (activeFilter === 'stock') {
      return items.filter(it => it.category === 'stock');
    }
    return items;
  }

  function renderList() {
    if (!els.list) return;

    if (isLoading && items.length === 0) {
      els.list.innerHTML = '<div class="notif-loading">Đang tải thông báo...</div>';
      return;
    }

    const filtered = getFilteredItems();
    if (filtered.length === 0) {
      const emptyMsg = activeFilter === 'unread'
        ? 'Bạn đã đọc hết tất cả thông báo.'
        : (activeFilter === 'stock'
          ? 'Chưa có thông báo hàng về kho nào.'
          : (activeFilter === 'order'
            ? 'Chưa có cập nhật đơn hàng nào.'
            : 'Bạn chưa có thông báo nào.'));
      els.list.innerHTML = `
        <div class="notif-empty">
          <div class="notif-empty-icon" aria-hidden="true">🔔</div>
          <p>${escapeHtml(emptyMsg)}</p>
        </div>
      `;
      return;
    }

    els.list.innerHTML = filtered.map(it => {
      const meta = getTypeMeta(it.type);
      const href = safeUrl(it.linkUrl);
      const thumbHtml = it.image
        ? `<img class="notif-item-thumb" src="${escapeHtml(it.image)}" alt="" onerror="this.style.display='none'">`
        : '';

      return `
        <div class="notif-item ${it.isRead ? '' : 'is-unread'}" data-notif-id="${escapeHtml(it.id)}" data-href="${escapeHtml(href)}">
          <span class="notif-item-icon ${meta.cls}" aria-hidden="true">${renderIconSvg(it.type)}</span>
          <div class="notif-item-content">
            <div class="notif-item-top">
              <strong class="notif-item-title">${escapeHtml(it.title)}</strong>
              ${it.isRead ? '' : '<span class="notif-unread-dot" title="Chưa đọc"></span>'}
            </div>
            <p class="notif-item-msg">${escapeHtml(it.message)}</p>
            <div class="notif-item-meta">
              <span>${escapeHtml(formatRelativeTime(it.createdAt))}</span>
            </div>
          </div>
          ${thumbHtml}
          <button class="notif-item-delete" type="button" data-delete-notif-id="${escapeHtml(it.id)}" title="Xóa thông báo" aria-label="Xóa thông báo">&times;</button>
        </div>
      `;
    }).join('');
  }

  async function fetchNotifications() {
    if (stoppedPolling) return;
    isLoading = true;
    renderList();
    try {
      const res = await fetch('/api/notifications?limit=30', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (res.status === 401) {
        stoppedPolling = true;
        return;
      }
      const data = await res.json();
      if (data && handleSessionUserMismatch(data.userId)) return;
      if (res.ok && data && data.success) {
        items = Array.isArray(data.data) ? data.data : [];
        unreadCount = Math.max(0, Number(data.unreadCount) || 0);
        updateBadgeUI();
      }
    } catch (err) {
      // Non-fatal network error; keep existing cached list
    } finally {
      isLoading = false;
      renderList();
    }
  }

  async function fetchUnreadCountOnly() {
    if (stoppedPolling || !els.btn) return;
    try {
      const res = await fetch('/api/notifications/unread-count', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (res.status === 401) {
        stoppedPolling = true;
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        return;
      }
      const data = await res.json();
      if (data && handleSessionUserMismatch(data.userId)) return;
      if (res.ok && data && data.success) {
        const nextCount = Math.max(0, Number(data.unreadCount) || 0);
        const changed = nextCount !== unreadCount;
        unreadCount = nextCount;
        updateBadgeUI();
        if (isOpen && changed) {
          fetchNotifications();
        }
      }
    } catch (err) {}
  }

  function setDropdownOpen(open) {
    isOpen = Boolean(open);
    if (!els.dropdown || !els.btn) return;
    els.dropdown.hidden = !isOpen;
    els.dropdown.classList.toggle('is-open', isOpen);
    els.btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    if (isOpen) {
      fetchNotifications();
    }
  }

  async function handleMarkAllRead() {
    if (!els.markAllBtn || unreadCount === 0) return;
    els.markAllBtn.disabled = true;
    try {
      const res = await fetch('/api/notifications/read-all', {
        method: 'PATCH',
        credentials: 'same-origin'
      });
      if (res.status === 401) {
        stoppedPolling = true;
        return;
      }
      if (res.ok) {
        items = items.map(it => ({ ...it, isRead: true }));
        unreadCount = 0;
        renderList();
      }
    } catch (err) {
    } finally {
      updateBadgeUI();
    }
  }

  async function handleDeleteItem(notifId) {
    if (!notifId) return;
    const target = items.find(it => it.id === notifId);
    const wasUnread = Boolean(target && !target.isRead);
    items = items.filter(it => it.id !== notifId);
    if (wasUnread && unreadCount > 0) unreadCount -= 1;
    updateBadgeUI();
    renderList();

    try {
      const res = await fetch(`/api/notifications/${encodeURIComponent(notifId)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && typeof data.unreadCount === 'number') {
          unreadCount = Math.max(0, data.unreadCount);
          updateBadgeUI();
        }
      }
    } catch (err) {}
  }

  async function handleItemNavigate(itemEl) {
    if (isNavigating) return;
    isNavigating = true;

    const notifId = itemEl.getAttribute('data-notif-id') || '';
    const targetHref = safeUrl(itemEl.getAttribute('data-href') || '/profile');
    const item = items.find(it => it.id === notifId);

    if (notifId && item && !item.isRead) {
      item.isRead = true;
      if (unreadCount > 0) unreadCount -= 1;
      updateBadgeUI();
      try {
        await Promise.race([
          fetch(`/api/notifications/${encodeURIComponent(notifId)}/read`, {
            method: 'PATCH',
            credentials: 'same-origin',
            keepalive: true
          }).catch(() => {}),
          new Promise(resolve => setTimeout(resolve, 400))
        ]);
      } catch (e) {}
    }

    setDropdownOpen(false);
    window.location.href = targetHref;
  }

  function init() {
    els.wrapper = document.getElementById('headerNotifWrapper');
    els.btn = document.getElementById('headerNotifBtn');
    els.badge = document.getElementById('headerNotifBadge');
    els.dropdown = document.getElementById('headerNotifDropdown');
    els.unreadPill = document.getElementById('notifDropdownUnreadPill');
    els.markAllBtn = document.getElementById('notifMarkAllBtn');
    els.list = document.getElementById('headerNotifList');

    if (!els.wrapper || !els.btn || !els.dropdown) return;

    els.filterBtns = Array.from(els.dropdown.querySelectorAll('.notif-filter-btn'));
    updateBadgeUI();

    els.btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setDropdownOpen(!isOpen);
    });

    if (els.markAllBtn) {
      els.markAllBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        handleMarkAllRead();
      });
    }

    els.filterBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        activeFilter = btn.getAttribute('data-notif-filter') || 'all';
        els.filterBtns.forEach(b => b.classList.toggle('is-active', b === btn));
        renderList();
      });
    });

    if (els.list) {
      els.list.addEventListener('click', (e) => {
        const delBtn = e.target.closest('.notif-item-delete');
        if (delBtn) {
          e.preventDefault();
          e.stopPropagation();
          handleDeleteItem(delBtn.getAttribute('data-delete-notif-id'));
          return;
        }
        const itemEl = e.target.closest('.notif-item');
        if (itemEl) {
          e.preventDefault();
          handleItemNavigate(itemEl);
        }
      });
    }

    document.addEventListener('click', (e) => {
      if (isOpen && els.wrapper && !els.wrapper.contains(e.target)) {
        setDropdownOpen(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen) {
        setDropdownOpen(false);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        fetchUnreadCountOnly();
      }
    });

    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchUnreadCountOnly();
      }
    }, POLL_INTERVAL_MS);

    window.AtelierNotifications = {
      refresh: fetchNotifications,
      refreshCount: fetchUnreadCountOnly
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

