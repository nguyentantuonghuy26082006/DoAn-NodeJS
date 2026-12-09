/**
 * ATELIER ACCESSORIES - CLIENT INTERACTIVITY
 * Features: Flash sale countdown, Cart management, Toast notifications,
 * Lookbook hotspots, Gallery thumbnail switcher, Live search.
 */

document.addEventListener('DOMContentLoaded', () => {
  initHeaderScroll();
  initMegaDropdowns();
  initCountdownTimer();
  initGallerySwitcher();
  initCartInteractions();
  initWishlistInteractions();
  initLookbookHotspots();
  initColorSwatches();
  initQuantitySpinners();
  initToasts();
  initHeroVideo();
  initAdminSidebar();
});

// Hero Video Autoplay Assurance
function initHeroVideo() {
  const heroVideo = document.querySelector('.portal-bg-video');
  if (!heroVideo) return;
  heroVideo.muted = true;
  heroVideo.play().catch(() => {});
}

// Sticky Header transition
function initHeaderScroll() {
  const header = document.querySelector('.site-header');
  if (!header) return;
  const isHome = header.classList.contains('home-header');
  const onScroll = () => {
    const threshold = isHome ? 80 : 30;
    if (window.scrollY > threshold) {
      header.classList.add('scrolled');
    } else {
      header.classList.remove('scrolled');
    }
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

// Mega Dropdowns hover and click handling
function initMegaDropdowns() {
  const dropdownItems = document.querySelectorAll('.nav-item.has-mega-dropdown');
  if (!dropdownItems.length) return;

  dropdownItems.forEach(item => {
    item.addEventListener('mouseenter', () => {
      item.classList.add('hover-active');
    });
    item.addEventListener('mouseleave', () => {
      item.classList.remove('hover-active');
    });

    const trigger = item.querySelector('.dropdown-trigger');
    if (trigger) {
      trigger.addEventListener('click', (e) => {
        const isActive = item.classList.contains('is-active');
        dropdownItems.forEach(other => other.classList.remove('is-active'));
        if (!isActive) {
          item.classList.add('is-active');
        }
      });
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.nav-item.has-mega-dropdown')) {
      dropdownItems.forEach(item => item.classList.remove('is-active'));
    }
  });
}

// Flash Sale Countdown Timer (Hours : Minutes : Seconds)
function initCountdownTimer() {
  const timerHours = document.getElementById('timer-hours');
  const timerMins = document.getElementById('timer-mins');
  const timerSecs = document.getElementById('timer-secs');
  if (!timerHours || !timerMins || !timerSecs) return;

  // Set target to midnight or 8 hours from now
  let totalSeconds = 8 * 3600 + 45 * 60 + 20;

  setInterval(() => {
    if (totalSeconds <= 0) totalSeconds = 24 * 3600;
    totalSeconds--;

    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;

    timerHours.textContent = String(h).padStart(2, '0');
    timerMins.textContent = String(m).padStart(2, '0');
    timerSecs.textContent = String(s).padStart(2, '0');
  }, 1000);
}

// Product Detail Image Gallery Switcher
function initGallerySwitcher() {
  const mainImg = document.getElementById('main-product-img');
  const thumbs = document.querySelectorAll('.gallery-thumb');
  if (!mainImg || !thumbs.length) return;

  thumbs.forEach(thumb => {
    thumb.addEventListener('click', () => {
      thumbs.forEach(t => {
        t.classList.remove('active');
        t.style.borderColor = 'transparent';
      });
      thumb.classList.add('active');
      thumb.style.borderColor = '#0F172A';
      const targetSrc = thumb.dataset.large || thumb.src;
      mainImg.src = targetSrc;

      if (typeof window.syncVariantFromImage === 'function') {
        window.syncVariantFromImage(targetSrc);
      }
    });
  });
}

// Cart System (Strict Per-Account MongoDB Sync + Guest-Only LocalStorage)
const GUEST_CART_KEY = 'atelier_cart_guest';
const GUEST_VOUCHER_KEY = 'atelier_voucher_guest';

function purgeLegacySharedCartKeys() {
  try {
    localStorage.removeItem('atelier_cart');
    localStorage.removeItem('atelier_applied_voucher');
  } catch (e) {}
}
purgeLegacySharedCartKeys();

function getCurrentUserId() {
  return String(window.__ATELIER_USER_ID__ || '').trim();
}

function isAuthenticatedUser() {
  return Boolean(getCurrentUserId());
}

function getVoucherStorageKey() {
  const uid = getCurrentUserId();
  return uid ? `atelier_voucher_${uid}` : GUEST_VOUCHER_KEY;
}

function readGuestCartFromStorage() {
  try {
    const raw = JSON.parse(localStorage.getItem(GUEST_CART_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (e) {
    return [];
  }
}

let activeCartItems = isAuthenticatedUser()
  ? (Array.isArray(window.__ATELIER_SERVER_CART__) ? window.__ATELIER_SERVER_CART__.slice() : [])
  : readGuestCartFromStorage();

function getCart() {
  if (!isAuthenticatedUser()) {
    activeCartItems = readGuestCartFromStorage();
  }
  return Array.isArray(activeCartItems) ? activeCartItems.slice() : [];
}

function updateCartBadge() {
  const cart = getCart();
  const totalQty = cart.reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 1), 0);
  const badges = document.querySelectorAll('.cart-count-badge');
  badges.forEach(badge => {
    badge.textContent = totalQty;
    badge.style.display = totalQty > 0 ? 'flex' : 'none';
  });
}

async function refreshCartFromServer() {
  purgeLegacySharedCartKeys();
  if (!isAuthenticatedUser()) {
    activeCartItems = readGuestCartFromStorage();
    updateCartBadge();
    return getCart();
  }
  try {
    const res = await fetch('/api/cart', { cache: 'no-store' });
    if (res.status === 401) {
      window.__ATELIER_USER_ID__ = '';
      activeCartItems = readGuestCartFromStorage();
      updateCartBadge();
      return getCart();
    }
    const json = await res.json();
    if (json && json.success && json.data && Array.isArray(json.data.items)) {
      activeCartItems = json.data.items;
      updateCartBadge();
    }
  } catch (e) {}
  return getCart();
}

function saveCart(cart) {
  const cleanCart = Array.isArray(cart) ? cart.slice() : [];
  activeCartItems = cleanCart;
  updateCartBadge();
  if (isAuthenticatedUser()) {
    const p = fetch('/api/cart', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({ items: cleanCart })
    })
      .then(r => r.json())
      .then(json => {
        if (json && json.success && json.data && Array.isArray(json.data.items)) {
          activeCartItems = json.data.items;
          updateCartBadge();
        }
        return { ok: true, cart: activeCartItems };
      })
      .catch(() => ({ ok: false, cart: activeCartItems }));
    window.__ATELIER_LAST_CART_SYNC__ = p;
    return p;
  }
  try {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(cleanCart));
  } catch (e) {}
  return Promise.resolve({ ok: true, cart: cleanCart });
}

function addToCart(product) {
  if (!product || !product.id) return Promise.resolve({ ok: false });

  // Strict price validation: NEVER allow 0 VND or NaN
  const price = Number(product.price);
  if (isNaN(price) || price <= 0) {
    showToast('Lỗi: Giá sản phẩm không hợp lệ, không thể thêm vào giỏ hàng!', 'error');
    console.error('addToCart blocked invalid price:', product);
    return Promise.resolve({ ok: false });
  }
  product.price = price;
  product.quantity = Math.max(1, parseInt(product.quantity, 10) || 1);
  product.color = product.color || 'Tiêu chuẩn';
  product.size = product.size ? String(product.size).trim() : '';

  if (isAuthenticatedUser()) {
    const syncPromise = fetch('/api/cart/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productId: product.id,
        name: product.name,
        price: product.price,
        image: product.image || '',
        color: product.color,
        size: product.size,
        variantId: product.variantId || '',
        quantity: product.quantity
      })
    })
      .then(async res => {
        const json = await res.json();
        if (!res.ok || !json.success) {
          showToast((json && json.message) || 'Không thể thêm sản phẩm vào giỏ hàng!', 'error');
          return { ok: false, message: json && json.message };
        }
        activeCartItems = Array.isArray(json.data?.items) ? json.data.items : activeCartItems;
        updateCartBadge();
        showToast(json.message || `Đã thêm ${product.quantity}x "${product.name}" vào giỏ hàng!`, 'success');
        return { ok: true, cart: activeCartItems };
      })
      .catch(() => {
        showToast('Lỗi kết nối máy chủ khi cập nhật giỏ hàng!', 'error');
        return { ok: false };
      });
    window.__ATELIER_LAST_CART_SYNC__ = syncPromise;
    return syncPromise;
  }

  const cart = readGuestCartFromStorage();
  const existing = cart.find(item =>
    item.id === product.id &&
    String(item.color || 'Tiêu chuẩn') === String(product.color || 'Tiêu chuẩn') &&
    String(item.size || '') === String(product.size || '') &&
    String(item.variantId || '') === String(product.variantId || '')
  );
  if (existing) {
    const prevQty = parseInt(existing.quantity, 10) || 0;
    existing.quantity = prevQty + product.quantity;
    existing.price = price;
  } else {
    cart.push(product);
  }
  activeCartItems = cart;
  try {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(cart));
  } catch (e) {}
  updateCartBadge();
  showToast(`Đã thêm ${product.quantity}x "${product.name}" vào giỏ hàng!`, 'success');
  const resolved = Promise.resolve({ ok: true, cart });
  window.__ATELIER_LAST_CART_SYNC__ = resolved;
  return resolved;
}

async function updateCartItemQty(index, delta) {
  const cart = getCart();
  const target = cart[index];
  if (!target) return { ok: false, cart };
  const curQty = parseInt(target.quantity, 10) || 1;
  const nextQty = curQty + Number(delta || 0);

  if (isAuthenticatedUser()) {
    try {
      const endpoint = '/api/cart/items';
      const method = nextQty <= 0 ? 'DELETE' : 'PATCH';
      const payload = nextQty <= 0
        ? { productId: target.productId || target.id, color: target.color || '', size: target.size || '', variantId: target.variantId || '', index }
        : { productId: target.productId || target.id, color: target.color || '', size: target.size || '', variantId: target.variantId || '', index, quantity: nextQty };

      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        showToast((json && json.message) || 'Không thể cập nhật số lượng!', 'error');
        return { ok: false, cart: activeCartItems };
      }
      activeCartItems = Array.isArray(json.data?.items) ? json.data.items : [];
      updateCartBadge();
      return { ok: true, cart: activeCartItems };
    } catch (e) {
      showToast('Lỗi kết nối máy chủ khi cập nhật giỏ hàng!', 'error');
      return { ok: false, cart: activeCartItems };
    }
  }

  if (nextQty <= 0) {
    cart.splice(index, 1);
  } else {
    target.quantity = nextQty;
  }
  await saveCart(cart);
  return { ok: true, cart };
}

async function removeCartItem(index) {
  const cart = getCart();
  const target = cart[index];
  if (!target) return { ok: false, cart };

  if (isAuthenticatedUser()) {
    try {
      const res = await fetch('/api/cart/items', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: target.productId || target.id,
          color: target.color || '',
          size: target.size || '',
          variantId: target.variantId || '',
          index
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        showToast((json && json.message) || 'Không thể xóa sản phẩm!', 'error');
        return { ok: false, cart: activeCartItems };
      }
      activeCartItems = Array.isArray(json.data?.items) ? json.data.items : [];
      updateCartBadge();
      return { ok: true, cart: activeCartItems };
    } catch (e) {
      showToast('Lỗi kết nối máy chủ khi xóa sản phẩm!', 'error');
      return { ok: false, cart: activeCartItems };
    }
  }

  cart.splice(index, 1);
  await saveCart(cart);
  return { ok: true, cart };
}

async function clearCart() {
  purgeLegacySharedCartKeys();
  try {
    localStorage.removeItem(getVoucherStorageKey());
    if (!isAuthenticatedUser()) localStorage.removeItem(GUEST_CART_KEY);
  } catch (e) {}
  activeCartItems = [];
  updateCartBadge();

  if (isAuthenticatedUser()) {
    try {
      await fetch('/api/cart', { method: 'DELETE', keepalive: true });
    } catch (e) {}
  }
}

function syncCartItemsFromPayload(items) {
  if (Array.isArray(items)) {
    activeCartItems = items;
    updateCartBadge();
  }
}

window.getCart = getCart;
window.saveCart = saveCart;
window.addToCart = addToCart;
window.updateCartItemQty = updateCartItemQty;
window.removeCartItem = removeCartItem;
window.clearCart = clearCart;
window.refreshCartFromServer = refreshCartFromServer;
window.syncCartItemsFromPayload = syncCartItemsFromPayload;
window.getVoucherStorageKey = getVoucherStorageKey;

function initCartInteractions() {
  updateCartBadge();

  // Clear client session cart artifacts immediately when clicking Logout
  document.querySelectorAll('a[href="/logout"]').forEach(link => {
    link.addEventListener('click', () => {
      purgeLegacySharedCartKeys();
      try {
        localStorage.removeItem(getVoucherStorageKey());
        localStorage.removeItem(GUEST_CART_KEY);
      } catch (e) {}
      activeCartItems = [];
    });
  });

  // Quick Add buttons on product cards (links without button tag navigate directly to Choose Size)
  document.querySelectorAll('button.quick-add-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const card = btn.closest('.product-card');
      if (!card) return;
      const rawPrice = card.dataset.price;
      const cleanPrice = Number(rawPrice) || 0;
      if (cleanPrice <= 0) {
        showToast('Lỗi: Giá sản phẩm không hợp lệ!', 'error');
        return;
      }
      const product = {
        id: card.dataset.id,
        name: card.dataset.name,
        price: cleanPrice,
        image: card.dataset.image,
        color: card.dataset.color || 'Tiêu chuẩn',
        size: card.dataset.size || '',
        variantId: card.dataset.variantId || '',
        quantity: 1
      };
      addToCart(product);
    });
  });

  // Product detail "Add To Cart" button
  const detailAddBtn = document.getElementById('detail-add-to-cart');
  if (detailAddBtn) {
    detailAddBtn.addEventListener('click', () => {
      const activeColor = document.querySelector('.variant-btn.active') || document.querySelector('.variant-color-btn.active');
      const activeSizeBtn = document.querySelector('#pdp-size-grid .pdp-size-pill.active');
      const qtyInput = document.querySelector('.qty-input');
      const cleanColor = detailAddBtn.dataset.color || (activeColor ? (activeColor.dataset.colorName || activeColor.dataset.name || activeColor.textContent.trim()) : 'Tiêu chuẩn');
      const cleanSize = detailAddBtn.dataset.size || (activeSizeBtn ? (activeSizeBtn.dataset.sizeName || activeSizeBtn.textContent.trim()) : '');
      const requiresSize = detailAddBtn.dataset.requiresSize === 'true';

      if (requiresSize && !cleanSize) {
        showToast('Vui lòng chọn kích thước (size) phù hợp trước khi thêm vào giỏ hàng!', 'warning');
        return;
      }
      
      // Multi-layer price resolution:
      // 1. From button dataset.price
      let resolvedPrice = Number(detailAddBtn.dataset.price);

      // 2. If invalid, try active variant dataset.price
      if (!resolvedPrice || isNaN(resolvedPrice) || resolvedPrice <= 0) {
        if (activeColor && activeColor.dataset.price && Number(activeColor.dataset.price) > 0) {
          resolvedPrice = Number(activeColor.dataset.price);
        }
      }

      // 3. If still invalid, parse text directly from #detail-price-main
      if (!resolvedPrice || isNaN(resolvedPrice) || resolvedPrice <= 0) {
        const priceText = document.getElementById('detail-price-main')?.textContent || '';
        const digits = priceText.replace(/[^\d]/g, '');
        if (digits) resolvedPrice = Number(digits);
      }

      // Security check: Must never be 0 or negative
      if (!resolvedPrice || isNaN(resolvedPrice) || resolvedPrice <= 0) {
        showToast('Lỗi: Không tìm thấy giá sản phẩm hợp lệ. Vui lòng tải lại trang!', 'error');
        return;
      }

      const cleanQty = Math.max(1, parseInt(qtyInput ? qtyInput.value : 1, 10) || 1);

      const product = {
        id: detailAddBtn.dataset.id,
        name: detailAddBtn.dataset.name,
        price: resolvedPrice,
        image: detailAddBtn.dataset.image,
        color: cleanColor,
        size: cleanSize,
        variantId: detailAddBtn.dataset.variantId || (activeColor ? (activeColor.dataset.variantId || activeColor.dataset.id || '') : ''),
        quantity: cleanQty
      };
      addToCart(product);
    });
  }
}

window.addEventListener('pageshow', (e) => {
  if (e.persisted) {
    refreshCartFromServer();
  }
});

// Interactive Lookbook Hotspots
function initLookbookHotspots() {
  const hotspots = document.querySelectorAll('.lookbook-hotspot');
  hotspots.forEach(spot => {
    spot.addEventListener('mouseenter', () => {
      const targetId = spot.dataset.target;
      const card = document.getElementById(targetId);
      if (card) {
        card.style.borderColor = 'var(--text-main)';
        card.style.transform = 'translateX(10px)';
        card.style.boxShadow = 'var(--shadow-md)';
      }
    });
    spot.addEventListener('mouseleave', () => {
      const targetId = spot.dataset.target;
      const card = document.getElementById(targetId);
      if (card) {
        card.style.borderColor = 'var(--border-subtle)';
        card.style.transform = 'translateX(0)';
        card.style.boxShadow = 'none';
      }
    });
  });
}

// Color Swatches interaction
function initColorSwatches() {
  document.querySelectorAll('.swatch-dot').forEach(dot => {
    dot.addEventListener('click', (e) => {
      e.stopPropagation();
      const parent = dot.closest('.product-card');
      if (parent) {
        parent.querySelectorAll('.swatch-dot').forEach(d => d.classList.remove('active'));
        dot.classList.add('active');
        if (dot.dataset.img) {
          const mainImg = parent.querySelector('.primary-img');
          if (mainImg) mainImg.src = dot.dataset.img;
          parent.dataset.image = dot.dataset.img;
        }
        if (dot.dataset.color) {
          parent.dataset.color = dot.dataset.color;
        }
        if (dot.dataset.variantId !== undefined) {
          parent.dataset.variantId = dot.dataset.variantId;
        }
        if (dot.dataset.price) {
          const vPrice = Number(dot.dataset.price) || 0;
          const vOrig = Number(dot.dataset.orig) || vPrice;
          const vDisc = (vOrig > vPrice && vPrice > 0)
            ? Math.max(1, Math.floor(((vOrig - vPrice) / vOrig) * 100 + 1e-9))
            : 0;
          const fmt = n => new Intl.NumberFormat('vi-VN').format(n) + ' đ';

          const curEl = parent.querySelector('.current-price');
          const origEl = parent.querySelector('.original-price');
          const rateEl = parent.querySelector('.discount-rate');
          const badgeEl = parent.querySelector('.js-card-discount-badge');

          if (curEl && vPrice > 0) curEl.textContent = fmt(vPrice);
          if (origEl && rateEl) {
            if (vOrig > vPrice && vDisc > 0) {
              origEl.textContent = fmt(vOrig);
              origEl.style.display = '';
              rateEl.textContent = `-${vDisc}%`;
              rateEl.style.display = '';
            } else {
              origEl.style.display = 'none';
              rateEl.style.display = 'none';
            }
          }
          if (badgeEl) {
            if (vDisc > 0) {
              badgeEl.textContent = `-${vDisc}%`;
              badgeEl.style.display = '';
            } else {
              badgeEl.style.display = 'none';
            }
          }
          if (vPrice > 0) parent.dataset.price = String(vPrice);
        }
      }
    });
  });

  // Variant buttons on detail page
  document.querySelectorAll('.variant-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.variant-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });
}

// Quantity Spinner (+ / -)
function initQuantitySpinners() {
  document.querySelectorAll('.qty-spinner').forEach(spinner => {
    if (spinner.dataset.spinnerInit === 'true') return;

    const minus = spinner.querySelector('.qty-minus');
    const plus = spinner.querySelector('.qty-plus');
    const input = spinner.querySelector('.qty-input');
    if (!input) return;

    // Nếu nút bấm đã có thuộc tính onclick riêng (ví dụ ở trang chi tiết sản phẩm), bỏ qua không gắn thêm listener để tránh bị tăng gấp đôi (+2)
    if ((minus && minus.hasAttribute('onclick')) || (plus && plus.hasAttribute('onclick'))) {
      return;
    }

    spinner.dataset.spinnerInit = 'true';

    if (minus) {
      minus.addEventListener('click', (e) => {
        e.preventDefault();
        let val = parseInt(input.value, 10) || 1;
        if (val > 1) {
          input.value = val - 1;
          input.dispatchEvent(new Event('change'));
        }
      });
    }
    if (plus) {
      plus.addEventListener('click', (e) => {
        e.preventDefault();
        let val = parseInt(input.value, 10) || 1;
        const max = parseInt(input.getAttribute('max'), 10) || 999;
        if (val < max) {
          input.value = val + 1;
          input.dispatchEvent(new Event('change'));
        } else {
          if (typeof showToast === 'function') {
            showToast(`Sản phẩm chỉ còn tối đa ${max} cái trong kho!`, 'info');
          }
        }
      });
    }
  });
}

// Toast Notification System
function showToast(message, type = 'info') {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <span class="toast-icon">${type === 'success' ? '✓' : (type === 'error' ? '✕' : 'ℹ')}</span>
    <span class="toast-message">${message}</span>
  `;

  container.appendChild(toast);

  // Trigger animation
  requestAnimationFrame(() => {
    toast.classList.add('show');
  });

  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

function initToasts() {
  // Expose to window
  window.showToast = showToast;
}

// Mobile Navigation Drawer Toggle
function initMobileDrawer() {
  const menuBtn = document.getElementById('mobile-menu-btn');
  const drawer = document.getElementById('mobile-drawer');
  const closeBtn = document.getElementById('close-drawer-btn');
  const overlay = document.getElementById('mobile-drawer-overlay');
  const accordionBtn = document.getElementById('shop-accordion-btn');
  const accordionContent = document.getElementById('shop-accordion-content');

  if (menuBtn && drawer) {
    menuBtn.addEventListener('click', () => {
      drawer.classList.add('open');
      document.body.style.overflow = 'hidden';
    });
  }

  const closeDrawer = () => {
    if (drawer) {
      drawer.classList.remove('open');
      document.body.style.overflow = '';
    }
  };

  if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
  if (overlay) overlay.addEventListener('click', closeDrawer);

  if (accordionBtn && accordionContent) {
    accordionBtn.addEventListener('click', () => {
      accordionContent.classList.toggle('open');
      const icon = accordionBtn.querySelector('i');
      if (icon) {
        icon.style.transform = accordionContent.classList.contains('open') ? 'rotate(180deg)' : 'rotate(0deg)';
      }
    });
  }
}

function escapeSearchHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeSearchVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function highlightSearchMatch(text, query) {
  const chars = Array.from(String(text || '').normalize('NFC'));
  const rawJoined = chars.join('');
  const qNorm = normalizeSearchVi(String(query || '').trim().slice(0, 100));
  if (!qNorm) return escapeSearchHtml(rawJoined);

  let normText = '';
  const origIndices = [];
  for (let i = 0; i < chars.length; i++) {
    const chNorm = normalizeSearchVi(chars[i]);
    for (let k = 0; k < chNorm.length; k++) {
      normText += chNorm[k];
      origIndices.push(i);
    }
  }

  const tokens = Array.from(new Set(qNorm.split(/\s+/).filter(Boolean))).slice(0, 8);
  const ranges = [];
  for (const tok of tokens) {
    let pos = normText.indexOf(tok);
    while (pos !== -1) {
      const startOrig = origIndices[pos];
      const endOrig = origIndices[pos + tok.length - 1] + 1;
      ranges.push([startOrig, endOrig]);
      pos = normText.indexOf(tok, pos + tok.length);
    }
  }

  if (!ranges.length) return escapeSearchHtml(rawJoined);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    if (ranges[i][0] <= prev[1]) {
      prev[1] = Math.max(prev[1], ranges[i][1]);
    } else {
      merged.push(ranges[i]);
    }
  }

  let out = '';
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s > cursor) out += escapeSearchHtml(chars.slice(cursor, s).join(''));
    out += `<mark class="search-hl">${escapeSearchHtml(chars.slice(s, e).join(''))}</mark>`;
    cursor = e;
  }
  if (cursor < chars.length) out += escapeSearchHtml(chars.slice(cursor).join(''));
  return out;
}

function sanitizeSearchImageUrl(url) {
  const clean = String(url || '').trim();
  if (/^\/(?!\/)/.test(clean) || /^https?:\/\//i.test(clean) || /^data:image\//i.test(clean)) {
    return clean;
  }
  return '/images/placeholder-accessory.svg';
}

function formatSearchPrice(n) {
  return new Intl.NumberFormat('vi-VN').format(Math.max(0, Number(n) || 0)) + 'đ';
}

function bindLiveSearchAutocomplete({
  inputEl,
  panelEl,
  popularEl,
  liveEl,
  formEl = null,
  clearBtnEl = null,
  isMobileDrawer = false
}) {
  if (!inputEl || !panelEl || !liveEl) return;

  let debounceTimer = null;
  let activeController = null;
  let lastRenderedQuery = null;
  let lastFetchedAt = 0;
  let activeIndex = -1;
  let isComposing = false;

  function syncClearBtn() {
    if (clearBtnEl) {
      clearBtnEl.style.display = inputEl.value.length > 0 ? '' : 'none';
    }
  }

  function openPanel() {
    if (isMobileDrawer) {
      panelEl.style.display = 'block';
    } else {
      panelEl.classList.add('show');
    }
    inputEl.setAttribute('aria-expanded', 'true');
  }

  function closePanel() {
    activeIndex = -1;
    if (isMobileDrawer) {
      panelEl.style.display = 'none';
    } else {
      panelEl.classList.remove('show');
    }
    inputEl.setAttribute('aria-expanded', 'false');
  }

  function showPopularMode() {
    lastRenderedQuery = null;
    activeIndex = -1;
    liveEl.style.display = 'none';
    liveEl.innerHTML = '';
    if (popularEl) {
      popularEl.style.display = 'block';
      openPanel();
    } else {
      closePanel();
    }
  }

  function renderErrorFallback(query) {
    lastRenderedQuery = null;
    activeIndex = -1;
    liveEl.innerHTML = `
      <a class="search-result-footer" href="/shop?search=${encodeURIComponent(query)}">
        Không thể tải gợi ý lúc này. Nhấn để tìm "${escapeSearchHtml(query)}" trong cửa hàng &rarr;
      </a>
    `;
    liveEl.style.display = 'block';
    openPanel();
  }

  function renderLiveResults(query, data) {
    const items = Array.isArray(data && data.suggestions) ? data.suggestions : [];
    const cats = Array.isArray(data && data.categories) ? data.categories : [];
    const totalMatches = Number(data && data.totalMatches) || items.length;
    activeIndex = -1;

    let html = '';
    if (cats.length > 0) {
      html += `
        <div class="search-live-section-title">Danh mục phù hợp</div>
        <div class="search-cat-chips">
          ${cats.map(c => `<a class="search-cat-chip" href="/shop?category=${encodeURIComponent(c.slug || c.id)}">${highlightSearchMatch(c.name, query)} <span style="opacity:0.65;">(${Number(c.itemCount) || 0})</span></a>`).join('')}
        </div>
      `;
    }

    if (items.length > 0) {
      html += `
        <div class="search-live-section-title">Sản phẩm gợi ý (${totalMatches})</div>
        <div class="search-result-list">
          ${items.map(p => {
            const href = `/product/${encodeURIComponent(p.slug || p.id)}`;
            const imgSrc = escapeSearchHtml(sanitizeSearchImageUrl(p.image));
            const badgeHtml = !p.inStock
              ? '<span style="color:#DC2626;font-weight:700;">• Hết hàng</span>'
              : (p.discount > 0 ? `<span style="color:#E11D48;font-weight:700;">-${Number(p.discount)}%</span>` : '');
            return `
              <a class="search-result-item" href="${href}">
                <img class="search-result-thumb" src="${imgSrc}" alt="${escapeSearchHtml(p.name)}" onerror="this.onerror=null;this.src='/images/placeholder-accessory.svg';">
                <div class="search-result-info">
                  <div class="search-result-title">${highlightSearchMatch(p.name, query)}</div>
                  <div class="search-result-meta">
                    <span>${escapeSearchHtml(p.categoryName || 'Phụ kiện')}</span>
                    ${badgeHtml}
                  </div>
                </div>
                <div class="search-result-price-col">
                  <span class="search-result-price">${formatSearchPrice(p.price)}</span>
                  ${p.originalPrice > p.price && p.discount > 0 ? `<span class="search-result-orig">${formatSearchPrice(p.originalPrice)}</span>` : ''}
                </div>
              </a>
            `;
          }).join('')}
        </div>
        <a class="search-result-footer" href="/shop?search=${encodeURIComponent(query)}">
          Xem tất cả ${totalMatches} kết quả cho "${escapeSearchHtml(query)}" &rarr;
        </a>
      `;
      if (popularEl) popularEl.style.display = 'none';
    } else if (cats.length > 0) {
      html += `
        <div class="search-empty-state">
          Chưa có sản phẩm nào khớp trực tiếp — bạn có thể chọn danh mục gợi ý ở trên.
        </div>
      `;
      if (popularEl) popularEl.style.display = 'none';
    } else {
      html += `
        <div class="search-empty-state">
          Không tìm thấy sản phẩm nào khớp với "<strong>${escapeSearchHtml(query)}</strong>"
        </div>
      `;
      if (popularEl) popularEl.style.display = 'block';
    }

    liveEl.innerHTML = html;
    liveEl.style.display = 'block';
    openPanel();
  }

  async function fetchSuggestions(rawVal, { silent = false } = {}) {
    const q = String(rawVal || '').trim().slice(0, 100);
    if (!q) {
      showPopularMode();
      return;
    }

    if (activeController) {
      activeController.abort();
    }
    activeController = new AbortController();

    if (!silent && lastRenderedQuery === null) {
      liveEl.innerHTML = '<div class="search-loading-state">Đang tìm sản phẩm phù hợp...</div>';
      liveEl.style.display = 'block';
      openPanel();
    }

    try {
      const res = await fetch(`/api/products/suggest?q=${encodeURIComponent(q)}&limit=6`, {
        cache: 'no-store',
        signal: activeController.signal
      });
      const json = await res.json();
      if (inputEl.value.trim().slice(0, 100) !== q) return;
      if (res.ok && json && json.success && json.data) {
        lastRenderedQuery = q;
        lastFetchedAt = Date.now();
        renderLiveResults(q, json.data);
      } else {
        renderErrorFallback(q);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (inputEl.value.trim().slice(0, 100) !== q) return;
      renderErrorFallback(q);
    }
  }

  syncClearBtn();

  inputEl.addEventListener('compositionstart', () => {
    isComposing = true;
  });

  inputEl.addEventListener('compositionend', () => {
    isComposing = false;
  });

  inputEl.addEventListener('focus', () => {
    const q = inputEl.value.trim().slice(0, 100);
    if (!q) {
      showPopularMode();
    } else if (lastRenderedQuery === q && (Date.now() - lastFetchedAt) < 10000) {
      openPanel();
    } else {
      if (lastRenderedQuery === q) {
        openPanel();
      }
      fetchSuggestions(q, { silent: lastRenderedQuery === q });
    }
  });

  inputEl.addEventListener('input', () => {
    syncClearBtn();
    const q = inputEl.value.trim().slice(0, 100);
    if (debounceTimer) clearTimeout(debounceTimer);
    if (!q) {
      if (activeController) activeController.abort();
      showPopularMode();
      return;
    }
    openPanel();
    debounceTimer = setTimeout(() => {
      fetchSuggestions(q);
    }, 160);
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229 || isComposing) return;
    if (e.key === 'Escape') {
      closePanel();
      return;
    }
    const rows = Array.from(liveEl.querySelectorAll('.search-result-item, .search-result-footer'));
    if (!rows.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      openPanel();
      activeIndex = (activeIndex + 1) % rows.length;
      rows.forEach((r, idx) => r.classList.toggle('is-active', idx === activeIndex));
      rows[activeIndex].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = activeIndex <= 0 ? rows.length - 1 : activeIndex - 1;
      rows.forEach((r, idx) => r.classList.toggle('is-active', idx === activeIndex));
      rows[activeIndex].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && activeIndex >= 0 && rows[activeIndex]) {
      e.preventDefault();
      window.location.href = rows[activeIndex].getAttribute('href');
    }
  });

  if (formEl) {
    formEl.addEventListener('submit', (e) => {
      const trimmed = inputEl.value.trim().slice(0, 100);
      inputEl.value = trimmed;
      if (!trimmed) {
        e.preventDefault();
        if (window.location.pathname === '/shop') {
          const params = new URLSearchParams(window.location.search);
          if (params.has('search')) {
            params.delete('search');
            params.delete('page');
            const qs = params.toString();
            window.location.href = '/shop' + (qs ? `?${qs}` : '');
            return;
          }
        }
        inputEl.focus();
        showPopularMode();
      }
    });
  }

  if (clearBtnEl) {
    clearBtnEl.addEventListener('click', (e) => {
      e.preventDefault();
      if (window.location.pathname === '/shop') {
        const params = new URLSearchParams(window.location.search);
        if (params.has('search')) {
          params.delete('search');
          params.delete('page');
          const qs = params.toString();
          window.location.href = '/shop' + (qs ? `?${qs}` : '');
          return;
        }
      }
      if (debounceTimer) clearTimeout(debounceTimer);
      if (activeController) activeController.abort();
      inputEl.value = '';
      lastRenderedQuery = null;
      syncClearBtn();
      showPopularMode();
      inputEl.focus();
    });
  }

  document.addEventListener('click', (e) => {
    if (!inputEl.contains(e.target) && !panelEl.contains(e.target) && !(clearBtnEl && clearBtnEl.contains(e.target))) {
      closePanel();
    }
  });
}

// Header & Mobile Search Suggestions (Live Autocomplete)
function initSearchSuggestions() {
  bindLiveSearchAutocomplete({
    inputEl: document.getElementById('header-search-input'),
    panelEl: document.getElementById('search-suggestions'),
    popularEl: document.getElementById('search-popular-panel'),
    liveEl: document.getElementById('search-live-panel'),
    formEl: document.getElementById('header-search-form'),
    clearBtnEl: document.getElementById('header-search-clear'),
    isMobileDrawer: false
  });

  bindLiveSearchAutocomplete({
    inputEl: document.getElementById('mobile-search-input'),
    panelEl: document.getElementById('mobile-search-suggestions'),
    popularEl: null,
    liveEl: document.getElementById('mobile-search-suggestions'),
    formEl: document.getElementById('mobile-search-form'),
    clearBtnEl: null,
    isMobileDrawer: true
  });
}

// Mega Dropdown (Click Toggle + Smooth Hover + Outside Dismiss)
function initMegaDropdown() {
  const megaItems = document.querySelectorAll('.nav-item.has-mega-dropdown');
  if (!megaItems.length) return;

  megaItems.forEach(item => {
    const trigger = item.querySelector('.dropdown-trigger');

    // Desktop hover
    item.addEventListener('mouseenter', () => {
      megaItems.forEach(other => {
        if (other !== item) other.classList.remove('is-active');
      });
      item.classList.add('is-active');
    });

    item.addEventListener('mouseleave', () => {
      item.classList.remove('is-active');
    });

    // Click / Touch toggle
    if (trigger) {
      trigger.addEventListener('click', (e) => {
        if (window.innerWidth < 1200) {
          e.preventDefault();
          const wasActive = item.classList.contains('is-active');
          megaItems.forEach(other => other.classList.remove('is-active'));
          if (!wasActive) item.classList.add('is-active');
        }
      });
    }
  });

  // Close when clicking outside
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.nav-item.has-mega-dropdown')) {
      megaItems.forEach(item => item.classList.remove('is-active'));
    }
  });
}

// Call initializers on DOM load
document.addEventListener('DOMContentLoaded', () => {
  initMobileDrawer();
  initSearchSuggestions();
  initMegaDropdown();
  initHeroSlider();
});

// Hero Portal Slider (SceneAI Inset Card)
function initHeroSlider() {
  const portal = document.querySelector('.sceneai-portal-card, .hero-slider-section');
  if (!portal) return;

  const slides = portal.querySelectorAll('.portal-slide, .hero-slide');
  const dots = portal.querySelectorAll('.portal-dot, .hero-dot');
  const prevBtn = portal.querySelector('.portal-nav-arrow.prev, .hero-slider-nav.prev');
  const nextBtn = portal.querySelector('.portal-nav-arrow.next, .hero-slider-nav.next');

  if (!slides.length) return;

  let currentIndex = 0;
  let timer = null;

  function goToSlide(index) {
    slides[currentIndex].classList.remove('active');
    if (dots[currentIndex]) dots[currentIndex].classList.remove('active');

    currentIndex = (index + slides.length) % slides.length;

    slides[currentIndex].classList.add('active');
    if (dots[currentIndex]) dots[currentIndex].classList.add('active');
  }

  function startAutoplay() {
    stopAutoplay();
    timer = setInterval(() => {
      goToSlide(currentIndex + 1);
    }, 5500);
  }

  function stopAutoplay() {
    if (timer) clearInterval(timer);
  }

  if (prevBtn) {
    prevBtn.addEventListener('click', (e) => {
      e.preventDefault();
      goToSlide(currentIndex - 1);
      startAutoplay();
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', (e) => {
      e.preventDefault();
      goToSlide(currentIndex + 1);
      startAutoplay();
    });
  }

  dots.forEach((dot, idx) => {
    dot.addEventListener('click', () => {
      goToSlide(idx);
      startAutoplay();
    });
  });

  portal.addEventListener('mouseenter', stopAutoplay);
  portal.addEventListener('mouseleave', startAutoplay);

  startAutoplay();
}

// Admin Sidebar Collapsible Toggle & LocalStorage State
function initAdminSidebar() {
  const toggleBtn = document.getElementById('adminSidebarToggle');
  const collapseBtn = document.getElementById('sidebarCollapseBtn');
  const adminLayout = document.querySelector('.admin-layout');

  if (!adminLayout && !toggleBtn && !collapseBtn) return;

  function setSidebarState(isCollapsed) {
    if (isCollapsed) {
      document.documentElement.classList.add('admin-sidebar-collapsed');
      if (adminLayout) adminLayout.classList.add('collapsed');
      try { localStorage.setItem('admin_sidebar_collapsed', 'true'); } catch (e) {}
    } else {
      document.documentElement.classList.remove('admin-sidebar-collapsed');
      if (adminLayout) adminLayout.classList.remove('collapsed');
      try { localStorage.setItem('admin_sidebar_collapsed', 'false'); } catch (e) {}
    }

    // Trigger window resize so Chart.js charts and layout recalculate width smoothly
    setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 240);

    if (window.lucide && typeof lucide.createIcons === 'function') {
      lucide.createIcons();
    }
  }

  function toggleSidebar() {
    const isCurrentlyCollapsed = document.documentElement.classList.contains('admin-sidebar-collapsed') ||
      (adminLayout && adminLayout.classList.contains('collapsed'));
    setSidebarState(!isCurrentlyCollapsed);
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      toggleSidebar();
    });
  }

  if (collapseBtn) {
    collapseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      toggleSidebar();
    });
  }

  // Keyboard shortcut Ctrl+B or Cmd+B to toggle sidebar (familiar standard)
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      if (document.querySelector('.admin-layout')) {
        e.preventDefault();
        toggleSidebar();
      }
    }
  });
}

// Global Handler for VIP Club / Newsletter Subscription across all pages
async function handleNewsletterSubscribe(event, form, source) {
  if (event) event.preventDefault();
  const input = form.querySelector('input[type="email"]');
  if (!input) return;

  const email = input.value.trim();
  if (!email) {
    if (typeof showToast === 'function') showToast('Vui lòng nhập địa chỉ email của bạn!', 'error');
    return;
  }

  const submitBtn = form.querySelector('button[type="submit"]');
  const originalBtnText = submitBtn ? submitBtn.innerHTML : '';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span>Đang gửi...</span>';
  }

  try {
    const res = await fetch('/api/newsletter/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, source: source || 'Website' })
    });

    const data = await res.json();

    if (data.success) {
      const msg =
        data.message ||
        (data.isNew
          ? `👑 Chúc mừng bạn đã gia nhập VIP Club của Atelier! Mã ưu đãi của bạn: ${data.voucherCode} (Giảm 100K).`
          : `👑 Bạn đã là thành viên VIP của Atelier! Mã ưu đãi của bạn: ${data.voucherCode}.`);
      const toastType = data.emailSent === false ? 'info' : 'success';

      if (typeof showToast === 'function') {
        showToast(msg, toastType);
      } else {
        alert(msg);
      }
      form.reset();
    } else {
      if (typeof showToast === 'function') {
        showToast(data.message || 'Không thể đăng ký lúc này. Vui lòng thử lại!', 'error');
      } else {
        alert(data.message || 'Đăng ký thất bại!');
      }
    }
  } catch (err) {
    console.error('Newsletter error:', err);
    if (typeof showToast === 'function') {
      showToast('Có lỗi kết nối mạng. Vui lòng thử lại!', 'error');
    }
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalBtnText;
    }
  }
}
window.handleNewsletterSubscribe = handleNewsletterSubscribe;

// Per-Account Wishlist (MongoDB Atlas persistent, strict user isolation)
function initWishlistInteractions() {
  let activeWishlistIds = Array.isArray(window.__ATELIER_WISHLIST_IDS__)
    ? window.__ATELIER_WISHLIST_IDS__.map(id => String(id))
    : [];

  function syncUI() {
    const idSet = new Set(activeWishlistIds.map(String));
    document.querySelectorAll('.js-wishlist-toggle').forEach(btn => {
      const pid = String(btn.getAttribute('data-product-id') || '').trim();
      const isSaved = Boolean(pid && idSet.has(pid));
      btn.classList.toggle('is-wishlisted', isSaved);
      btn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
      btn.setAttribute('title', isSaved ? 'Bỏ khỏi danh sách yêu thích' : 'Lưu vào danh sách yêu thích');
      const labelEl = btn.querySelector('.pdp-wishlist-label');
      if (labelEl) {
        labelEl.textContent = isSaved ? 'Đã lưu' : 'Yêu thích';
      }
    });

    document.querySelectorAll('.wishlist-count-badge').forEach(badge => {
      const count = activeWishlistIds.length;
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.style.display = count > 0 ? 'flex' : 'none';
    });
  }

  function syncFromServer(nextIds) {
    activeWishlistIds = Array.isArray(nextIds) ? nextIds.map(id => String(id)) : [];
    window.__ATELIER_WISHLIST_IDS__ = activeWishlistIds.slice();
    syncUI();
  }

  async function toggle(productId, triggerBtn) {
    const pid = String(productId || '').trim();
    if (!pid) return null;

    if (!window.__ATELIER_USER_ID__) {
      showToast('Vui lòng đăng nhập để lưu sản phẩm yêu thích.', 'info');
      const nextTarget = `${window.location.pathname || '/'}${window.location.search || ''}`;
      setTimeout(() => {
        window.location.href = `/login?redirect=${encodeURIComponent(nextTarget)}`;
      }, 450);
      return null;
    }

    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const res = await fetch('/api/wishlist/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: pid })
      });
      if (res.status === 401) {
        showToast('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', 'info');
        const nextTarget = `${window.location.pathname || '/'}${window.location.search || ''}`;
        setTimeout(() => {
          window.location.href = `/login?redirect=${encodeURIComponent(nextTarget)}`;
        }, 450);
        return null;
      }
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Không thể cập nhật danh sách yêu thích.');
      }
      const nextIds = (data.data && Array.isArray(data.data.productIds)) ? data.data.productIds : [];
      syncFromServer(nextIds);
      showToast(data.message || (data.saved ? 'Đã lưu vào danh sách yêu thích.' : 'Đã bỏ khỏi danh sách yêu thích.'), data.saved ? 'success' : 'info');
      return data;
    } catch (err) {
      showToast(err.message || 'Lỗi kết nối máy chủ.', 'error');
      return null;
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.js-wishlist-toggle');
    if (!btn) return;
    if (btn.getAttribute('data-wishlist-managed') === 'profile') return;
    e.preventDefault();
    e.stopPropagation();
    const pid = btn.getAttribute('data-product-id') || '';
    toggle(pid, btn);
  });

  document.querySelectorAll('a[href="/logout"]').forEach(link => {
    link.addEventListener('click', () => {
      syncFromServer([]);
    });
  });

  window.AtelierWishlist = {
    getIds: () => activeWishlistIds.slice(),
    has: (pid) => activeWishlistIds.includes(String(pid || '').trim()),
    syncUI,
    syncFromServer,
    toggle
  };

  syncUI();
}

