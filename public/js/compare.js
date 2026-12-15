(function () {
  'use strict';

  const STORAGE_KEY = 'atelier_compare_v1';
  const MAX_ITEMS = 3;

  let pendingSwitch = null;

  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatVnd(amount) {
    const n = Math.max(0, Math.round(Number(amount) || 0));
    return `${new Intl.NumberFormat('vi-VN').format(n)}đ`;
  }

  function toast(msg, type) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type || 'info');
    }
  }

  function defaultState() {
    return {
      categoryId: '',
      categoryName: '',
      collapsed: false,
      items: []
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaultState();
      const items = Array.isArray(parsed.items)
        ? parsed.items
            .filter(it => it && it.id)
            .slice(0, MAX_ITEMS)
            .map(it => ({
              id: String(it.id),
              name: String(it.name || 'Phụ kiện ATELIER'),
              slug: String(it.slug || it.id),
              image: String(it.image || '/images/placeholder-accessory.svg'),
              price: Math.max(0, Number(it.price) || 0)
            }))
        : [];
      return {
        categoryId: items.length > 0 ? String(parsed.categoryId || '') : '',
        categoryName: items.length > 0 ? String(parsed.categoryName || 'Phụ kiện') : '',
        collapsed: Boolean(parsed.collapsed),
        items
      };
    } catch (e) {
      return defaultState();
    }
  }

  function saveState(state) {
    try {
      const clean = {
        categoryId: state.items.length > 0 ? String(state.categoryId || '') : '',
        categoryName: state.items.length > 0 ? String(state.categoryName || 'Phụ kiện') : '',
        collapsed: Boolean(state.collapsed),
        items: (state.items || []).slice(0, MAX_ITEMS)
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch (e) {}
  }

  function isComparePage() {
    return String(window.location.pathname || '').startsWith('/compare');
  }

  function isAdminPage() {
    return String(window.location.pathname || '').startsWith('/admin');
  }

  function buildCompareUrl(ids) {
    const clean = (ids || []).map(x => String(x || '').trim()).filter(Boolean).slice(0, MAX_ITEMS);
    if (clean.length === 0) return '/compare?cleared=1';
    return `/compare?ids=${encodeURIComponent(clean.join(','))}`;
  }

  function syncToggleButtons() {
    const state = loadState();
    const selectedSet = new Set(state.items.map(it => String(it.id)));

    document.querySelectorAll('.js-compare-toggle').forEach(btn => {
      const pid = String(btn.getAttribute('data-product-id') || '').trim();
      const active = Boolean(pid && selectedSet.has(pid));
      btn.classList.toggle('is-comparing', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      const labelEl = btn.querySelector('.pdp-compare-label');
      if (labelEl) {
        labelEl.textContent = active
          ? `Đã chọn so sánh (${state.items.length}/${MAX_ITEMS})`
          : 'So sánh với mẫu cùng danh mục';
      } else {
        btn.setAttribute(
          'title',
          active ? 'Bỏ khỏi danh sách so sánh' : 'So sánh sản phẩm cùng danh mục'
        );
      }
    });
  }

  function ensureDockContainer() {
    let dock = document.getElementById('atelierCompareDock');
    if (!dock) {
      dock = document.createElement('div');
      dock.id = 'atelierCompareDock';
      dock.className = 'compare-dock';
      dock.setAttribute('role', 'region');
      dock.setAttribute('aria-label', 'Thanh so sánh sản phẩm');
      document.body.appendChild(dock);
    }
    return dock;
  }

  function renderDock() {
    if (isAdminPage() || isComparePage()) return;
    const state = loadState();
    const existing = document.getElementById('atelierCompareDock');

    if (state.items.length === 0 && !pendingSwitch) {
      if (existing) existing.style.display = 'none';
      return;
    }

    const dock = ensureDockContainer();
    dock.style.display = 'block';

    if (state.collapsed && !pendingSwitch) {
      dock.classList.add('is-collapsed');
      dock.innerHTML = `
        <button type="button" class="compare-dock-pill" data-dock-expand>
          <span class="compare-dock-pill-dot"></span>
          <span>So sánh · ${escapeHtml(state.categoryName || 'Phụ kiện')} (${state.items.length}/${MAX_ITEMS})</span>
        </button>
      `;
      return;
    }

    dock.classList.remove('is-collapsed');

    const switchBannerHtml = pendingSwitch
      ? `
        <div class="compare-dock-switch-alert">
          <div class="compare-dock-switch-text">
            Đang chọn <strong>${escapeHtml(state.categoryName)}</strong>. Đổi sang so sánh <strong>${escapeHtml(pendingSwitch.categoryName)} (${escapeHtml(pendingSwitch.item.name)})</strong>?
          </div>
          <div class="compare-dock-switch-actions">
            <button type="button" class="compare-dock-btn-confirm" data-dock-confirm-switch>Đổi danh mục</button>
            <button type="button" class="compare-dock-btn-cancel" data-dock-cancel-switch>Giữ lại</button>
          </div>
        </div>
      `
      : '';

    const slotsHtml = [];
    for (let i = 0; i < MAX_ITEMS; i++) {
      const it = state.items[i];
      if (it) {
        slotsHtml.push(`
          <div class="compare-dock-slot is-filled">
            <img src="${escapeHtml(it.image)}" alt="${escapeHtml(it.name)}" onerror="this.onerror=null;this.src='/images/placeholder-accessory.svg';">
            <div class="compare-dock-slot-info">
              <div class="compare-dock-slot-name">${escapeHtml(it.name)}</div>
              <div class="compare-dock-slot-price">${it.price > 0 ? escapeHtml(formatVnd(it.price)) : ''}</div>
            </div>
            <button type="button" class="compare-dock-slot-remove" data-dock-remove="${escapeHtml(it.id)}" title="Bỏ sản phẩm này" aria-label="Bỏ ${escapeHtml(it.name)}">&times;</button>
          </div>
        `);
      } else {
        slotsHtml.push(`
          <div class="compare-dock-slot is-empty">
            <span>Mẫu #${i + 1}</span>
          </div>
        `);
      }
    }

    const canOpen = state.items.length >= 2;
    const compareHref = buildCompareUrl(state.items.map(it => it.id));

    dock.innerHTML = `
      ${switchBannerHtml}
      <div class="compare-dock-bar">
        <div class="compare-dock-head">
          <span class="compare-dock-cat-badge">${escapeHtml(state.categoryName || 'Phụ kiện')}</span>
          <span class="compare-dock-count">Đã chọn <strong>${state.items.length}/${MAX_ITEMS}</strong> mẫu</span>
        </div>
        <div class="compare-dock-slots">${slotsHtml.join('')}</div>
        <div class="compare-dock-cta">
          <a class="compare-dock-go-btn ${canOpen ? 'is-ready' : 'is-hint'}" href="${escapeHtml(compareHref)}">
            ${canOpen ? `So sánh ngay (${state.items.length}) &rarr;` : 'Xem bảng'}
          </a>
          <button type="button" class="compare-dock-icon-btn" data-dock-clear title="Xóa tất cả" aria-label="Xóa danh sách so sánh">Xóa</button>
          <button type="button" class="compare-dock-icon-btn" data-dock-collapse title="Thu gọn" aria-label="Thu gọn thanh so sánh">&minus;</button>
        </div>
      </div>
    `;
  }

  function extractItemFromButton(btn) {
    return {
      id: String(btn.getAttribute('data-product-id') || '').trim(),
      name: String(btn.getAttribute('data-product-name') || 'Phụ kiện ATELIER').trim(),
      slug: String(btn.getAttribute('data-product-slug') || btn.getAttribute('data-product-id') || '').trim(),
      image: String(btn.getAttribute('data-product-image') || '/images/placeholder-accessory.svg').trim(),
      price: Math.max(0, Number(btn.getAttribute('data-product-price')) || 0),
      categoryId: String(btn.getAttribute('data-category-id') || '').trim(),
      categoryName: String(btn.getAttribute('data-category-name') || 'Phụ kiện').trim()
    };
  }

  function toggleItem(item) {
    if (!item || !item.id) return;
    const state = loadState();
    const idx = state.items.findIndex(it => String(it.id) === String(item.id));

    if (idx >= 0) {
      state.items.splice(idx, 1);
      pendingSwitch = null;
      saveState(state);
      syncToggleButtons();
      renderDock();
      toast(`Đã bỏ "${item.name}" khỏi danh sách so sánh.`, 'info');
      return;
    }

    if (
      state.items.length > 0 &&
      state.categoryId &&
      item.categoryId &&
      state.categoryId !== item.categoryId
    ) {
      pendingSwitch = {
        categoryId: item.categoryId,
        categoryName: item.categoryName || 'Danh mục mới',
        item: {
          id: item.id,
          name: item.name,
          slug: item.slug,
          image: item.image,
          price: item.price
        }
      };
      state.collapsed = false;
      saveState(state);
      renderDock();
      toast(`Chỉ so sánh sản phẩm cùng danh mục (${state.categoryName}). Bấm "Đổi danh mục" ở thanh dưới để chuyển.`, 'info');
      return;
    }

    if (state.items.length >= MAX_ITEMS) {
      state.collapsed = false;
      saveState(state);
      renderDock();
      toast(`Chỉ chọn tối đa ${MAX_ITEMS} sản phẩm cùng lúc. Hãy bỏ bớt 1 mẫu trước.`, 'info');
      return;
    }

    pendingSwitch = null;
    if (state.items.length === 0) {
      state.categoryId = item.categoryId;
      state.categoryName = item.categoryName || 'Phụ kiện';
    }
    state.collapsed = false;
    state.items.push({
      id: item.id,
      name: item.name,
      slug: item.slug,
      image: item.image,
      price: item.price
    });
    saveState(state);
    syncToggleButtons();
    renderDock();
    toast(
      state.items.length >= 2
        ? `Đã thêm "${item.name}" (${state.items.length}/${MAX_ITEMS}). Bấm "So sánh ngay" ở thanh dưới!`
        : `Đã thêm "${item.name}". Chọn thêm 1–2 mẫu ${state.categoryName} nữa để so sánh.`,
      'success'
    );
  }

  function removeById(id) {
    const cleanId = String(id || '').trim();
    const state = loadState();
    state.items = state.items.filter(it => String(it.id) !== cleanId);
    saveState(state);
    syncToggleButtons();
    renderDock();
  }

  function clearAll() {
    pendingSwitch = null;
    saveState(defaultState());
    syncToggleButtons();
    renderDock();
  }

  function bindGlobalEvents() {
    document.addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('.js-compare-toggle');
      if (toggleBtn) {
        e.preventDefault();
        e.stopPropagation();
        toggleItem(extractItemFromButton(toggleBtn));
        return;
      }

      if (e.target.closest('[data-dock-expand]')) {
        const s = loadState();
        s.collapsed = false;
        saveState(s);
        renderDock();
        return;
      }

      if (e.target.closest('[data-dock-collapse]')) {
        const s = loadState();
        s.collapsed = true;
        saveState(s);
        renderDock();
        return;
      }

      if (e.target.closest('[data-dock-clear]')) {
        clearAll();
        toast('Đã xóa danh sách so sánh.', 'info');
        return;
      }

      const remBtn = e.target.closest('[data-dock-remove]');
      if (remBtn) {
        removeById(remBtn.getAttribute('data-dock-remove'));
        return;
      }

      if (e.target.closest('[data-dock-confirm-switch]') && pendingSwitch) {
        const nextState = {
          categoryId: pendingSwitch.categoryId,
          categoryName: pendingSwitch.categoryName,
          collapsed: false,
          items: [pendingSwitch.item]
        };
        pendingSwitch = null;
        saveState(nextState);
        syncToggleButtons();
        renderDock();
        toast(`Đã chuyển sang so sánh danh mục ${nextState.categoryName}.`, 'success');
        return;
      }

      if (e.target.closest('[data-dock-cancel-switch]')) {
        pendingSwitch = null;
        renderDock();
      }
    });

    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY) {
        syncToggleButtons();
        renderDock();
      }
    });
  }

  function initComparePage() {
    if (!isComparePage()) return;

    const serverState = window.__ATELIER_COMPARE_STATE__ || {};
    const params = new URLSearchParams(window.location.search);
    const hasIdsParam = params.has('ids') && String(params.get('ids') || '').trim() !== '';
    const isClearedParam = params.get('cleared') === '1';

    if (isClearedParam) {
      saveState(defaultState());
    } else if (hasIdsParam) {
      const serverProducts = Array.isArray(serverState.products) ? serverState.products : [];
      if (serverProducts.length > 0 && serverState.activeCategory) {
        saveState({
          categoryId: String(serverState.activeCategory.id || ''),
          categoryName: String(serverState.activeCategory.name || 'Phụ kiện'),
          collapsed: false,
          items: serverProducts.map(p => ({
            id: String(p.id),
            name: String(p.name),
            slug: String(p.slug || p.id),
            image: String(p.image || '/images/placeholder-accessory.svg'),
            price: Math.max(0, Number(p.minPrice) || 0)
          }))
        });
      } else {
        saveState(defaultState());
      }
    } else {
      const saved = loadState();
      if (saved.items.length > 0) {
        window.location.replace(buildCompareUrl(saved.items.map(it => it.id)));
        return;
      }
    }

    const diffToggle = document.getElementById('compareDiffOnlyToggle');
    const compareTable = document.getElementById('compareSpecTable');
    const emptyDiffNotice = document.getElementById('compareDiffEmptyNotice');

    if (diffToggle && compareTable) {
      diffToggle.addEventListener('change', () => {
        const onlyDiff = Boolean(diffToggle.checked);
        compareTable.classList.toggle('is-diff-only', onlyDiff);
        let visibleDiffRows = 0;
        compareTable.querySelectorAll('tbody tr[data-diff]').forEach(row => {
          const isDiff = row.getAttribute('data-diff') === 'true';
          const show = !onlyDiff || isDiff;
          row.style.display = show ? '' : 'none';
          if (show) visibleDiffRows += 1;
        });

        compareTable.querySelectorAll('tbody tr.cmp-section-row').forEach(secRow => {
          let hasVisibleMember = false;
          let sibling = secRow.nextElementSibling;
          while (sibling && !sibling.classList.contains('cmp-section-row')) {
            if (sibling.style.display !== 'none') {
              hasVisibleMember = true;
              break;
            }
            sibling = sibling.nextElementSibling;
          }
          secRow.style.display = !onlyDiff || hasVisibleMember ? '' : 'none';
        });

        if (emptyDiffNotice) {
          emptyDiffNotice.style.display = onlyDiff && visibleDiffRows === 0 ? 'block' : 'none';
        }
      });
    }

    document.querySelectorAll('[data-compare-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        const removeId = String(btn.getAttribute('data-compare-remove') || '').trim();
        const currentIds = (Array.isArray(serverState.products) ? serverState.products : [])
          .map(p => String(p.id))
          .filter(id => id !== removeId);
        window.location.href = buildCompareUrl(currentIds);
      });
    });

    document.querySelectorAll('[data-compare-add-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const addId = String(btn.getAttribute('data-compare-add-id') || '').trim();
        if (!addId) return;
        const currentIds = (Array.isArray(serverState.products) ? serverState.products : []).map(p => String(p.id));
        if (!currentIds.includes(addId) && currentIds.length < MAX_ITEMS) {
          currentIds.push(addId);
        }
        window.location.href = buildCompareUrl(currentIds);
      });
    });

    const candidateSelect = document.getElementById('compareCandidateSelect');
    const candidateAddBtn = document.getElementById('compareCandidateAddBtn');
    if (candidateSelect && candidateAddBtn) {
      candidateAddBtn.addEventListener('click', () => {
        const addId = String(candidateSelect.value || '').trim();
        if (!addId) {
          toast('Vui lòng chọn một sản phẩm cùng danh mục để thêm.', 'info');
          return;
        }
        const currentIds = (Array.isArray(serverState.products) ? serverState.products : []).map(p => String(p.id));
        if (!currentIds.includes(addId) && currentIds.length < MAX_ITEMS) {
          currentIds.push(addId);
        }
        window.location.href = buildCompareUrl(currentIds);
      });
    }

    const clearBtn = document.getElementById('compareClearAllBtn');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        saveState(defaultState());
        window.location.href = '/compare?cleared=1';
      });
    }

    const copyBtn = document.getElementById('compareCopyLinkBtn');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const url = window.location.href;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(url);
            toast('Đã sao chép liên kết bảng so sánh!', 'success');
            return;
          }
        } catch (err) {}
        toast(url, 'info');
      });
    }

    document.querySelectorAll('[data-compare-quick-add]').forEach(btn => {
      btn.addEventListener('click', async () => {
        let payload = null;
        try {
          payload = JSON.parse(btn.getAttribute('data-compare-quick-add') || 'null');
        } catch (e) {}
        if (!payload || !payload.id || typeof window.addToCart !== 'function') return;
        btn.disabled = true;
        try {
          await window.addToCart({
            id: payload.id,
            name: payload.name,
            price: payload.price,
            image: payload.image,
            color: payload.color || 'Tiêu chuẩn',
            size: payload.size || '',
            variantId: payload.variantId || '',
            quantity: 1
          });
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  function init() {
    bindGlobalEvents();
    initComparePage();
    syncToggleButtons();
    renderDock();
  }

  window.AtelierCompare = {
    getState: loadState,
    toggle: toggleItem,
    remove: removeById,
    clear: clearAll,
    syncUI: () => {
      syncToggleButtons();
      renderDock();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

