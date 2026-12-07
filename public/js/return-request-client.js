(function () {
  const REASON_OPTIONS = [
    { code: 'wrong_size', label: 'Không vừa size / kích cỡ, muốn đổi size khác', types: ['exchange'] },
    { code: 'change_color_variant', label: 'Muốn đổi màu sắc / phiên bản khác', types: ['exchange'] },
    { code: 'not_suitable', label: 'Sản phẩm chưa phù hợp nhu cầu / muốn trả hàng', types: ['return_refund', 'exchange'] },
    { code: 'wrong_item_delivered', label: 'Giao nhầm mẫu / sai màu / sai size', types: ['exchange', 'return_refund'] },
    { code: 'defective_on_arrival', label: 'Sản phẩm lỗi kỹ thuật / trầy xước khi nhận', types: ['exchange', 'return_refund', 'warranty'] },
    { code: 'warranty_hardware', label: 'Hỏng khóa kéo / khóa tự động / chốt kim loại', types: ['warranty'] },
    { code: 'warranty_material', label: 'Bung chỉ khâu / lỗi da / bong tróc tự nhiên', types: ['warranty'] },
    { code: 'other', label: 'Lý do khác', types: ['exchange', 'return_refund', 'warranty'] }
  ];

  const STATUS_STYLE = {
    pending: { label: 'Chờ duyệt', bg: '#FEF3C7', color: '#B45309', border: '#FDE68A' },
    approved: { label: 'Đã duyệt (Đang xử lý)', bg: '#DBEAFE', color: '#1D4ED8', border: '#BFDBFE' },
    rejected: { label: 'Từ chối', bg: '#FEE2E2', color: '#B91C1C', border: '#FECACA' },
    completed: { label: 'Đã xử lý', bg: '#DCFCE7', color: '#15803D', border: '#BBF7D0' },
    cancelled: { label: 'Đã hủy', bg: '#F1F5F9', color: '#475569', border: '#E2E8F0' }
  };

  const TYPE_STYLE = {
    exchange: { label: 'Đổi hàng / Đổi size', bg: '#EFF6FF', color: '#1D4ED8' },
    return_refund: { label: 'Trả hàng hoàn tiền', bg: '#FEF3C7', color: '#B45309' },
    warranty: { label: 'Bảo hành 1 đổi 1', bg: '#F3E8FF', color: '#7E22CE' }
  };

  function esc(val) {
    return String(val || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMoney(v) {
    return new Intl.NumberFormat('vi-VN').format(Number(v) || 0) + 'đ';
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }

  function notify(msg, type) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type || 'info');
    } else {
      alert(msg);
    }
  }

  const BANK_GROUPS = [
    { key: 'popular', label: 'Ngân hàng phổ biến' },
    { key: 'domestic', label: 'Ngân hàng trong nước' },
    { key: 'digital', label: 'Ngân hàng số' },
    { key: 'international', label: 'Ngân hàng quốc tế tại VN' },
    { key: 'ewallet', label: 'Ví điện tử hỗ trợ VietQR' }
  ];

  function stripAccents(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .trim();
  }

  function getBankCatalog() {
    return Array.isArray(window.ATELIER_VN_BANKS) ? window.ATELIER_VN_BANKS : [];
  }

  const state = {
    order: null,
    phone: '',
    existingRequests: [],
    eligibility: null,
    selectedFiles: [],
    onSuccess: null,
    requestType: 'exchange',
    refundMethodPref: 'bank_transfer',
    bankDropdownOpen: false,
    bankHighlightedIdx: -1,
    bankFiltered: []
  };

  function getSelectedItemsFromDom() {
    const picked = [];
    if (!state.order) return picked;
    document.querySelectorAll('#rmaItemsList .rma-item-check:checked').forEach(chk => {
      const idx = Number(chk.getAttribute('data-idx'));
      const orig = (state.order.items || [])[idx];
      if (!orig) return;
      const qtyInput = document.querySelector(`#rmaItemsList .rma-item-qty[data-idx="${idx}"]`);
      const maxQty = Math.max(1, Number(orig.quantity) || 1);
      const qty = Math.min(maxQty, Math.max(1, Number(qtyInput ? qtyInput.value : maxQty) || 1));
      picked.push({
        itemIndex: idx,
        price: Math.max(0, Number(orig.price) || 0),
        quantity: qty
      });
    });
    return picked;
  }

  function calcEstimatedRefundClient() {
    const ord = state.order;
    if (!ord) return { selectedGross: 0, allocatedDiscount: 0, recommended: 0, remaining: 0 };
    const orderItems = Array.isArray(ord.items) ? ord.items : [];
    const rawSub = orderItems.reduce((s, it) => s + (Math.max(0, Number(it.price) || 0) * Math.max(1, Number(it.quantity) || 1)), 0);
    const subtotal = Number(ord.subtotal) > 0 ? Number(ord.subtotal) : rawSub;
    const discount = Math.max(0, Number(ord.discountAmount) || 0);
    const totalPaid = Math.max(0, Math.round(Number(ord.totalAmount) || 0)) || Math.max(0, rawSub - discount + (Number(ord.shippingFee) || 0));
    const priorRefunded = Math.max(0, Math.round(Number(ord.refundedAmount) || 0));
    const remaining = Math.max(0, totalPaid - priorRefunded);

    const selected = getSelectedItemsFromDom();
    const selectedGross = selected.reduce((s, it) => s + (it.price * it.quantity), 0);
    let allocatedDiscount = 0;
    if (subtotal > 0 && discount > 0 && selectedGross > 0) {
      allocatedDiscount = selectedGross >= subtotal
        ? Math.min(selectedGross, discount)
        : Math.round((selectedGross / subtotal) * discount);
    }
    const rawNet = Math.max(0, Math.round(selectedGross - allocatedDiscount));
    const recommended = Math.min(rawNet, remaining);
    return { selectedGross, allocatedDiscount, recommended, remaining, priorRefunded };
  }

  function renderRefundSection() {
    const sec = document.getElementById('rmaRefundSection');
    if (!sec) return;
    if (state.requestType !== 'return_refund') {
      sec.style.display = 'none';
      return;
    }
    sec.style.display = 'flex';

    const pm = String((state.order && state.order.paymentMethod) || 'cod').toLowerCase();
    const vnpWrap = document.getElementById('rmaVnpayPrefWrap');
    const bankHint = document.getElementById('rmaBankFieldsHint');
    const bankWrap = document.getElementById('rmaBankFieldsWrap');

    document.querySelectorAll('.atelier-rma-pref-card').forEach(card => {
      const pref = card.getAttribute('data-pref');
      const isSelected = pref === state.refundMethodPref;
      card.classList.toggle('is-active', isSelected);
      const radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = isSelected;
    });

    if (pm === 'vnpay') {
      if (vnpWrap) vnpWrap.style.display = 'flex';
      if (!['vnpay_original', 'bank_transfer'].includes(state.refundMethodPref)) {
        state.refundMethodPref = 'bank_transfer';
      }
      document.querySelectorAll('.atelier-rma-pref-card').forEach(card => {
        const pref = card.getAttribute('data-pref');
        const isSelected = pref === state.refundMethodPref;
        card.classList.toggle('is-active', isSelected);
        const radio = card.querySelector('input[type="radio"]');
        if (radio) radio.checked = isSelected;
      });
    } else {
      if (vnpWrap) vnpWrap.style.display = 'none';
      state.refundMethodPref = 'bank_transfer';
    }
    if (bankWrap) bankWrap.style.display = 'grid';
    if (bankHint) {
      bankHint.textContent =
        pm === 'vnpay' && state.refundMethodPref === 'vnpay_original'
          ? 'Tài khoản ngân hàng dự phòng (bắt buộc — shop chuyển khoản ngay qua VietQR nếu cổng VNPAY không hoàn về thẻ gốc):'
          : 'Thông tin tài khoản ngân hàng nhận hoàn tiền (shop chuyển khoản trực tiếp qua VietQR):';
    }

    const bd = calcEstimatedRefundClient();
    const estEl = document.getElementById('rmaEstimatedRefundText');
    const detEl = document.getElementById('rmaRefundEstimateDetail');
    if (estEl) estEl.textContent = `Dự kiến hoàn: ${formatMoney(bd.recommended)}`;
    if (detEl) {
      const parts = [`Giá trị SP trả: ${formatMoney(bd.selectedGross)}`];
      if (bd.allocatedDiscount > 0) parts.push(`Khấu trừ voucher phân bổ: -${formatMoney(bd.allocatedDiscount)}`);
      if (bd.priorRefunded > 0) parts.push(`Đơn đã hoàn trước đó: ${formatMoney(bd.priorRefunded)}`);
      parts.push(`Tối đa còn lại có thể hoàn: ${formatMoney(bd.remaining)}`);
      detEl.textContent = parts.join(' • ');
    }
  }

  function getActiveBlockingRequestForItem(itemIndex, item) {
    const reqs = Array.isArray(state.existingRequests) ? state.existingRequests : [];
    for (const r of reqs) {
      if (!r || !['pending', 'approved'].includes(r.status)) {
        if (!(r && r.status === 'completed' && r.requestType === 'return_refund')) continue;
      }
      const matched = (r.items || []).some(it => {
        if (Number(it.itemIndex) === Number(itemIndex)) return true;
        return (
          String(it.productId || '') === String(item.productId || '') &&
          String(it.color || '').trim() === String(item.color || 'Tiêu chuẩn').trim() &&
          String(it.size || '').trim() === String(item.size || '').trim()
        );
      });
      if (matched) return r;
    }
    return null;
  }

  function renderReasons() {
    const sel = document.getElementById('rmaReasonSelect');
    if (!sel) return;
    const filtered = REASON_OPTIONS.filter(r => r.types.includes(state.requestType));
    sel.innerHTML = filtered
      .map(r => `<option value="${esc(r.code)}">${esc(r.label)}</option>`)
      .join('');
  }

  function renderTypeCards() {
    document.querySelectorAll('#atelierReturnModal .rma-type-card').forEach(card => {
      const t = card.getAttribute('data-type');
      const isSelected = t === state.requestType;
      card.classList.toggle('is-active', isSelected);
      const radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = isSelected;
    });

    const notice = document.getElementById('rmaEligibilityNotice');
    if (notice && state.eligibility && state.eligibility[state.requestType]) {
      const el = state.eligibility[state.requestType];
      notice.style.display = 'block';
      if (el.eligible) {
        notice.style.background = '#ECFDF5';
        notice.style.border = '1px solid #A7F3D0';
        notice.style.color = '#065F46';
      } else {
        notice.style.background = '#FEF2F2';
        notice.style.border = '1px solid #FECACA';
        notice.style.color = '#B91C1C';
      }
      notice.textContent = el.summary || '';
    } else if (notice) {
      notice.style.display = 'none';
    }
  }

  function renderItems() {
    const container = document.getElementById('rmaItemsList');
    const blockedBanner = document.getElementById('rmaAllBlockedNotice');
    const submitBtn = document.getElementById('rmaSubmitBtn');
    if (!container || !state.order) return;
    const items = Array.isArray(state.order.items) ? state.order.items : [];
    if (!items.length) {
      container.innerHTML = '<div style="color:#64748B;font-size:0.85rem;">Đơn hàng không có sản phẩm.</div>';
      if (blockedBanner) blockedBanner.style.display = 'none';
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    let autoCheckedOne = false;
    let selectableCount = 0;
    const blockerCodes = [];

    container.innerHTML = items
      .map((it, idx) => {
        const blocker = getActiveBlockingRequestForItem(idx, it);
        const disabled = Boolean(blocker);
        if (disabled && blocker && blocker.requestCode && !blockerCodes.includes(blocker.requestCode)) {
          blockerCodes.push(blocker.requestCode);
        } else if (!disabled) {
          selectableCount += 1;
        }
        const checked = !disabled && !autoCheckedOne;
        if (checked) autoCheckedOne = true;
        const maxQty = Math.max(1, Number(it.quantity) || 1);
        const showExchangeInput = state.requestType === 'exchange' && !disabled;

        return `
          <div class="rma-item-row" data-item-index="${idx}" style="border: 1px solid ${disabled ? '#E5E7EB' : '#D1D5DB'}; border-radius: 10px; padding: 12px 14px; background: ${disabled ? '#F8F8F6' : '#FFFFFF'}; opacity: ${disabled ? '0.78' : '1'};">
            <div style="display: flex; align-items: center; gap: 12px;">
              <input type="checkbox" class="rma-item-check" data-idx="${idx}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} onchange="AtelierReturnModal.onItemsChanged()" style="width: 17px; height: 17px; accent-color: #111111; cursor: ${disabled ? 'not-allowed' : 'pointer'};">
              <img src="${esc(it.image || '/images/placeholder-accessory.svg')}" alt="${esc(it.productName)}" onerror="this.onerror=null;this.src='/images/placeholder-accessory.svg';" style="width: 48px; height: 56px; object-fit: cover; border-radius: 6px; border: 1px solid #E5E7EB;">
              <div style="flex: 1; min-width: 0;">
                <div style="font-weight: 700; font-size: 0.86rem; color: #111111;">${esc(it.productName)}</div>
                <div style="font-size: 0.75rem; color: #64748B; margin-top: 2px;">
                  Phân loại: ${esc(it.color || 'Tiêu chuẩn')}${it.size ? ` • Size ${esc(it.size)}` : ''} • Đã mua: ${maxQty} • ${formatMoney(it.price)}
                </div>
                ${blocker ? `<div style="margin-top: 5px; display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border-radius: 999px; background: #F6F3EC; border: 1px solid #DED4BE; font-size: 0.72rem; color: #8A692C; font-weight: 700;">Đã có phiếu ${esc(blocker.requestCode)} • ${esc(blocker.statusLabel)}</div>` : ''}
              </div>
              <div style="display: flex; align-items: center; gap: 6px;">
                <span style="font-size: 0.74rem; color: #64748B;">SL:</span>
                <input type="number" class="rma-item-qty" data-idx="${idx}" min="1" max="${maxQty}" value="${maxQty}" ${disabled ? 'disabled' : ''} oninput="AtelierReturnModal.onItemsChanged()" style="width: 52px; height: 34px; text-align: center; border: 1px solid #D1D5DB; border-radius: 7px; font-weight: 700; font-size: 0.84rem; background: ${disabled ? '#F3F4F6' : '#FFFFFF'};">
              </div>
            </div>
            <div class="rma-exchange-option-wrap" style="display: ${showExchangeInput ? 'block' : 'none'}; margin-top: 9px; padding-left: 29px;">
              <input type="text" class="rma-item-desired atelier-rma-input" data-idx="${idx}" maxlength="120" placeholder="Màu / Size bạn muốn đổi sang (ví dụ: Đổi sang Size 115cm hoặc màu Nâu Café)..." style="height: 36px; padding: 0 10px; font-size: 0.8125rem; background: #FAFAF8;">
            </div>
          </div>
        `;
      })
      .join('');

    if (blockedBanner) {
      if (selectableCount === 0) {
        blockedBanner.style.display = 'block';
        blockedBanner.innerHTML = `<strong>Tất cả sản phẩm trong đơn này đã có yêu cầu đang xử lý (${esc(blockerCodes.join(', '))}).</strong> Bạn không thể gửi thêm phiếu mới cho các sản phẩm đang xử lý — hãy đóng cửa sổ này để xem tiến độ hoặc hủy phiếu đang chờ duyệt ở mục <strong>Đổi Trả &amp; Bảo Hành</strong>.`;
      } else {
        blockedBanner.style.display = 'none';
      }
    }
    if (submitBtn) {
      submitBtn.disabled = selectableCount === 0;
    }
  }

  function renderEvidencePreviews() {
    const wrap = document.getElementById('rmaEvidencePreview');
    if (!wrap) return;
    if (!state.selectedFiles.length) {
      wrap.innerHTML = '';
      return;
    }
    wrap.innerHTML = state.selectedFiles
      .map((entry, idx) => `
        <div style="position: relative; width: 74px; height: 74px; border-radius: 8px; overflow: hidden; border: 1px solid #CBD5E1;">
          <img src="${esc(entry.previewUrl)}" alt="Minh chứng" style="width: 100%; height: 100%; object-fit: cover;">
          <button type="button" onclick="AtelierReturnModal.removeFile(${idx})" style="position: absolute; top: 3px; right: 3px; width: 20px; height: 20px; border-radius: 50%; border: none; background: rgba(15,23,42,0.8); color: #FFF; font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;">&times;</button>
        </div>
      `)
      .join('');
  }

  function clearError() {
    const errEl = document.getElementById('rmaModalError');
    if (errEl) {
      errEl.style.display = 'none';
      errEl.textContent = '';
    }
  }

  function showError(msg) {
    const errEl = document.getElementById('rmaModalError');
    if (errEl) {
      errEl.textContent = msg;
      errEl.style.display = 'block';
    }
  }

  function renderBankDropdown(rawQuery) {
    const dropdown = document.getElementById('rmaBankDropdown');
    if (!dropdown) return;
    const catalog = getBankCatalog();
    const q = stripAccents(rawQuery);
    const filtered = catalog.filter(b => {
      if (!q) return true;
      const hay = stripAccents(
        [b.shortName, b.code, b.fullName, b.bin].concat(Array.isArray(b.aliases) ? b.aliases : []).join(' ')
      );
      return hay.includes(q);
    });
    state.bankFiltered = filtered;
    if (state.bankHighlightedIdx >= filtered.length) {
      state.bankHighlightedIdx = filtered.length > 0 ? 0 : -1;
    }

    let html = '';
    if (!q) {
      const topBanks = catalog.filter(b => b.popular).slice(0, 8);
      if (topBanks.length) {
        html += `<div class="atelier-bank-chips-wrap">
          <div class="atelier-bank-chips-title">Chọn nhanh ngân hàng phổ biến</div>
          <div class="atelier-bank-chips">
            ${topBanks
              .map(
                b => `<button type="button" class="atelier-bank-chip" data-bank-name="${esc(b.shortName)}">${esc(b.shortName)}</button>`
              )
              .join('')}
          </div>
        </div>`;
      }
    }

    if (!filtered.length) {
      html += `<div class="atelier-bank-empty">Không tìm thấy "${esc(rawQuery)}" trong 56 ngân hàng VietQR. Bạn vẫn có thể giữ tên vừa nhập nếu là ngân hàng hợp lệ.</div>`;
      dropdown.innerHTML = html;
      return;
    }

    let flatIdx = 0;
    for (const grp of BANK_GROUPS) {
      const grpItems = filtered.filter(b => b.group === grp.key);
      if (!grpItems.length) continue;
      html += `<div class="atelier-bank-group-label">${esc(grp.label)} (${grpItems.length})</div>`;
      for (const b of grpItems) {
        const hi = flatIdx === state.bankHighlightedIdx ? ' is-highlighted' : '';
        html += `<button type="button" class="atelier-bank-option${hi}" data-bank-name="${esc(b.shortName)}" data-bank-idx="${flatIdx}">
          <span class="atelier-bank-option-main">
            <span class="atelier-bank-option-name">${esc(b.shortName)}</span>
            <span class="atelier-bank-option-full">${esc(b.fullName)}</span>
          </span>
          <span class="atelier-bank-code-badge">${esc(b.code)}</span>
        </button>`;
        flatIdx += 1;
      }
    }

    dropdown.innerHTML = html;
  }

  async function refreshEligibility() {
    if (!state.order || !state.order.orderCode) return;
    try {
      const res = await fetch('/api/returns/order-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode: state.order.orderCode,
          phone: state.phone || ''
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.eligibility) state.eligibility = data.eligibility;
        if (Array.isArray(data.requests)) state.existingRequests = data.requests;
        if (data.order) state.order = Object.assign({}, state.order, data.order);
        renderTypeCards();
        renderItems();
        renderRefundSection();
      }
    } catch (e) {}
  }

  const AtelierReturnModal = {
    open(order, options = {}) {
      const modal = document.getElementById('atelierReturnModal');
      if (!modal || !order) return;

      state.order = order;
      state.phone = String(options.phone || '').trim();
      state.existingRequests = Array.isArray(options.existingRequests) ? options.existingRequests : [];
      state.eligibility = options.eligibility || null;
      state.onSuccess = typeof options.onSuccess === 'function' ? options.onSuccess : null;
      state.requestType = 'exchange';
      state.refundMethodPref = 'bank_transfer';
      state.selectedFiles.forEach(f => {
        try { URL.revokeObjectURL(f.previewUrl); } catch (e) {}
      });
      state.selectedFiles = [];

      const codeEl = document.getElementById('rmaModalOrderCode');
      if (codeEl) codeEl.textContent = order.orderCode || '';
      const detailEl = document.getElementById('rmaReasonDetail');
      if (detailEl) detailEl.value = '';
      const bankNameEl = document.getElementById('rmaRefundBankName');
      const bankAccEl = document.getElementById('rmaRefundAccountNumber');
      const bankHolderEl = document.getElementById('rmaRefundAccountHolder');
      if (bankNameEl) bankNameEl.value = '';
      if (bankAccEl) bankAccEl.value = '';
      if (bankHolderEl) bankHolderEl.value = '';
      this.updateCounter('');
      clearError();

      renderTypeCards();
      renderReasons();
      renderItems();
      renderRefundSection();
      renderEvidencePreviews();
      this.closeBankDropdown();

      modal.style.display = 'flex';
      document.body.style.overflow = 'hidden';
      if (window.lucide) lucide.createIcons();

      refreshEligibility();
    },

    close() {
      this.closeBankDropdown();
      const modal = document.getElementById('atelierReturnModal');
      if (modal) modal.style.display = 'none';
      document.body.style.overflow = '';
    },

    openBankDropdown() {
      const dropdown = document.getElementById('rmaBankDropdown');
      const input = document.getElementById('rmaRefundBankName');
      const picker = document.getElementById('rmaBankPicker');
      const body = document.querySelector('#atelierReturnModal .atelier-rma-body');
      if (!dropdown) return;
      state.bankDropdownOpen = true;
      renderBankDropdown(input ? input.value : '');
      dropdown.style.display = 'block';
      if (picker && body) {
        setTimeout(() => {
          try {
            const pRect = picker.getBoundingClientRect();
            const bRect = body.getBoundingClientRect();
            if (pRect.bottom + 275 > bRect.bottom) {
              body.scrollBy({ top: pRect.bottom + 285 - bRect.bottom, behavior: 'smooth' });
            }
          } catch (e) {}
        }, 20);
      }
    },

    closeBankDropdown() {
      state.bankDropdownOpen = false;
      state.bankHighlightedIdx = -1;
      const dropdown = document.getElementById('rmaBankDropdown');
      if (dropdown) dropdown.style.display = 'none';
    },

    toggleBankDropdown() {
      if (state.bankDropdownOpen) this.closeBankDropdown();
      else {
        const input = document.getElementById('rmaRefundBankName');
        if (input) input.focus();
        this.openBankDropdown();
      }
    },

    onBankInput(val) {
      state.bankHighlightedIdx = 0;
      const dropdown = document.getElementById('rmaBankDropdown');
      state.bankDropdownOpen = true;
      renderBankDropdown(val);
      if (dropdown) dropdown.style.display = 'block';
    },

    onBankKeydown(e) {
      if (!e) return;
      if (e.key === 'Escape') {
        if (state.bankDropdownOpen) {
          e.preventDefault();
          e.stopPropagation();
          this.closeBankDropdown();
        }
        return;
      }
      if (!state.bankDropdownOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        this.openBankDropdown();
        return;
      }
      if (!state.bankDropdownOpen || !state.bankFiltered.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.bankHighlightedIdx = Math.min(state.bankFiltered.length - 1, state.bankHighlightedIdx + 1);
        renderBankDropdown((document.getElementById('rmaRefundBankName') || {}).value || '');
        const activeEl = document.querySelector('#rmaBankDropdown .atelier-bank-option.is-highlighted');
        if (activeEl && activeEl.scrollIntoView) activeEl.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.bankHighlightedIdx = Math.max(0, state.bankHighlightedIdx - 1);
        renderBankDropdown((document.getElementById('rmaRefundBankName') || {}).value || '');
        const activeEl = document.querySelector('#rmaBankDropdown .atelier-bank-option.is-highlighted');
        if (activeEl && activeEl.scrollIntoView) activeEl.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        const chosen = state.bankFiltered[state.bankHighlightedIdx >= 0 ? state.bankHighlightedIdx : 0];
        if (chosen) {
          e.preventDefault();
          this.selectBank(chosen.shortName);
        }
      }
    },

    selectBank(shortName) {
      const input = document.getElementById('rmaRefundBankName');
      if (input) input.value = shortName || '';
      this.closeBankDropdown();
      const accInput = document.getElementById('rmaRefundAccountNumber');
      if (accInput) accInput.focus();
    },

    onTypeChange(newType) {
      state.requestType = newType || 'exchange';
      renderTypeCards();
      renderReasons();
      renderRefundSection();
      document.querySelectorAll('#rmaItemsList .rma-exchange-option-wrap').forEach(el => {
        const row = el.closest('.rma-item-row');
        const chk = row ? row.querySelector('.rma-item-check') : null;
        const canShow = state.requestType === 'exchange' && chk && !chk.disabled;
        el.style.display = canShow ? 'block' : 'none';
      });
    },

    onRefundPrefChange(pref) {
      state.refundMethodPref = pref || 'bank_transfer';
      renderRefundSection();
    },

    onItemsChanged() {
      renderRefundSection();
    },

    updateCounter(val) {
      const c = document.getElementById('rmaDetailCounter');
      if (c) c.textContent = `${String(val || '').length} / 1500`;
    },

    handleFilesSelected(input) {
      clearError();
      const files = Array.from((input && input.files) || []);
      for (const file of files) {
        if (state.selectedFiles.length >= 4) {
          showError('Chỉ được đính kèm tối đa 4 ảnh minh chứng.');
          break;
        }
        if (file.size > 5 * 1024 * 1024) {
          showError(`Ảnh "${file.name}" vượt quá dung lượng tối đa 5MB.`);
          continue;
        }
        state.selectedFiles.push({
          file,
          previewUrl: URL.createObjectURL(file)
        });
      }
      if (input) input.value = '';
      renderEvidencePreviews();
    },

    removeFile(idx) {
      const removed = state.selectedFiles.splice(idx, 1)[0];
      if (removed && removed.previewUrl) {
        try { URL.revokeObjectURL(removed.previewUrl); } catch (e) {}
      }
      renderEvidencePreviews();
    },

    async submit(e) {
      if (e) e.preventDefault();
      clearError();
      if (!state.order) return;

      const selectedItems = [];
      document.querySelectorAll('#rmaItemsList .rma-item-check:checked').forEach(chk => {
        const idx = Number(chk.getAttribute('data-idx'));
        const orig = (state.order.items || [])[idx];
        if (!orig) return;
        const qtyInput = document.querySelector(`#rmaItemsList .rma-item-qty[data-idx="${idx}"]`);
        const desiredInput = document.querySelector(`#rmaItemsList .rma-item-desired[data-idx="${idx}"]`);
        selectedItems.push({
          itemIndex: idx,
          productId: orig.productId || '',
          productName: orig.productName || orig.name || '',
          color: orig.color || 'Tiêu chuẩn',
          size: orig.size || '',
          quantity: Math.max(1, Number(qtyInput ? qtyInput.value : orig.quantity) || 1),
          desiredOption: state.requestType === 'exchange' && desiredInput ? desiredInput.value.trim() : ''
        });
      });

      if (!selectedItems.length) {
        showError('Vui lòng chọn ít nhất 1 sản phẩm cần đổi trả / bảo hành.');
        return;
      }

      const reasonCode = (document.getElementById('rmaReasonSelect') || {}).value || 'other';
      const reasonDetail = ((document.getElementById('rmaReasonDetail') || {}).value || '').trim();
      if (reasonDetail.length < 5) {
        showError('Vui lòng nhập mô tả chi tiết tối thiểu 5 ký tự.');
        return;
      }

      let refundMethodPreference = '';
      let refundBankName = '';
      let refundAccountNumber = '';
      let refundAccountHolder = '';
      if (state.requestType === 'return_refund') {
        const pm = String((state.order && state.order.paymentMethod) || 'cod').toLowerCase();
        refundMethodPreference = pm === 'vnpay' && state.refundMethodPref === 'vnpay_original'
          ? 'vnpay_original'
          : 'bank_transfer';
        refundBankName = ((document.getElementById('rmaRefundBankName') || {}).value || '').trim();
        refundAccountNumber = ((document.getElementById('rmaRefundAccountNumber') || {}).value || '').trim();
        refundAccountHolder = ((document.getElementById('rmaRefundAccountHolder') || {}).value || '').trim();
        if (refundBankName.length < 2 || refundAccountNumber.replace(/[^A-Za-z0-9]/g, '').length < 6 || refundAccountHolder.length < 2) {
          showError('Vui lòng nhập đầy đủ Tên ngân hàng, Số tài khoản và Tên chủ tài khoản để nhận hoàn tiền.');
          return;
        }
      }

      const submitBtn = document.getElementById('rmaSubmitBtn');
      const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Đang gửi yêu cầu...';
      }

      try {
        let evidenceImages = [];
        if (state.selectedFiles.length > 0) {
          const fd = new FormData();
          state.selectedFiles.forEach(entry => fd.append('images', entry.file));
          const upHeaders = {
            'x-order-code': state.order.orderCode || ''
          };
          if (state.phone) upHeaders['x-order-phone'] = state.phone;

          const upRes = await fetch('/api/returns/upload-evidence', {
            method: 'POST',
            headers: upHeaders,
            body: fd
          });
          const upData = await upRes.json();
          if (!upRes.ok || !upData.success) {
            throw new Error(upData.message || 'Không thể tải ảnh minh chứng.');
          }
          evidenceImages = upData.urls || [];
        }

        const res = await fetch('/api/returns', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderCode: state.order.orderCode,
            phone: state.phone || '',
            requestType: state.requestType,
            items: selectedItems,
            reasonCode,
            reasonDetail,
            evidenceImages,
            refundMethodPreference,
            refundBankName,
            refundAccountNumber,
            refundAccountHolder
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.message || 'Không thể gửi yêu cầu đổi trả / bảo hành.');
        }

        notify(data.message || 'Đã gửi yêu cầu thành công!', 'success');
        this.close();
        if (state.onSuccess) {
          state.onSuccess(data.data);
        }
      } catch (err) {
        showError(err.message || 'Có lỗi xảy ra khi gửi yêu cầu.');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalBtnHtml;
          if (window.lucide) lucide.createIcons();
        }
      }
    },

    async cancelRequest(idOrCode, options = {}) {
      if (!confirm('Bạn có chắc chắn muốn hủy yêu cầu đổi trả / bảo hành này không?')) return;
      try {
        const res = await fetch(`/api/returns/${encodeURIComponent(idOrCode)}/cancel`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderCode: options.orderCode || '',
            phone: options.phone || ''
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.message || 'Không thể hủy yêu cầu.');
        }
        notify(data.message || 'Đã hủy yêu cầu thành công.', 'success');
        if (typeof options.onSuccess === 'function') {
          options.onSuccess(data.data);
        }
      } catch (err) {
        notify(err.message || 'Lỗi khi hủy yêu cầu.', 'error');
      }
    },

    renderRequestsListHtml(requests, options = {}) {
      const list = Array.isArray(requests) ? requests : [];
      if (!list.length) {
        return '<div style="text-align:center;padding:24px;color:#64748B;font-size:0.875rem;">Chưa có yêu cầu đổi trả / bảo hành nào.</div>';
      }

      return list
        .map(r => {
          const st = STATUS_STYLE[r.status] || STATUS_STYLE.pending;
          const tp = TYPE_STYLE[r.requestType] || TYPE_STYLE.exchange;
          const itemsHtml = (r.items || [])
            .map(
              it => `
              <div style="display:flex;align-items:center;gap:10px;padding:8px 10px;background:#F8FAFC;border-radius:8px;border:1px solid #E2E8F0;">
                <img src="${esc(it.image || '/images/placeholder-accessory.svg')}" alt="${esc(it.productName)}" onerror="this.onerror=null;this.src='/images/placeholder-accessory.svg';" style="width:40px;height:46px;object-fit:cover;border-radius:4px;">
                <div style="flex:1;min-width:0;">
                  <div style="font-weight:700;font-size:0.83rem;color:#0F172A;">${esc(it.productName)}</div>
                  <div style="font-size:0.74rem;color:#64748B;">
                    ${esc(it.color || 'Tiêu chuẩn')}${it.size ? ` • Size ${esc(it.size)}` : ''} • SL: ${Number(it.quantity) || 1}
                    ${it.desiredOption ? ` • Đổi sang: <strong style="color:#1D4ED8;">${esc(it.desiredOption)}</strong>` : ''}
                  </div>
                </div>
              </div>
            `
            )
            .join('');

          const imagesHtml =
            Array.isArray(r.evidenceImages) && r.evidenceImages.length
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                  ${r.evidenceImages
                    .map(
                      u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;width:54px;height:54px;border-radius:6px;overflow:hidden;border:1px solid #CBD5E1;"><img src="${esc(u)}" alt="Ảnh minh chứng" style="width:100%;height:100%;object-fit:cover;"></a>`
                    )
                    .join('')}
                </div>`
              : '';

          const cancelBtnHtml =
            r.status === 'pending'
              ? `<button type="button" class="rma-cancel-btn" data-rma-id="${esc(r.id)}" data-order-code="${esc(r.orderCode)}" style="background:#FEE2E2;color:#991B1B;border:none;padding:5px 11px;border-radius:6px;font-size:0.76rem;font-weight:700;cursor:pointer;">Hủy yêu cầu</button>`
              : '';

          return `
            <div class="rma-card" style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;padding:18px;box-shadow:0 1px 3px rgba(15,23,42,0.03);">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;border-bottom:1px solid #F1F5F9;padding-bottom:10px;margin-bottom:12px;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-family:monospace;font-size:0.95rem;color:#0F172A;">${esc(r.requestCode)}</strong>
                  <span style="background:${tp.bg};color:${tp.color};font-size:0.74rem;font-weight:700;padding:3px 9px;border-radius:999px;">${esc(tp.label)}</span>
                  <span style="font-size:0.78rem;color:#64748B;">Đơn: <strong>${esc(r.orderCode)}</strong></span>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span style="background:${st.bg};color:${st.color};border:1px solid ${st.border};font-size:0.74rem;font-weight:800;padding:3px 10px;border-radius:999px;">${esc(st.label)}</span>
                  ${cancelBtnHtml}
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px;">${itemsHtml}</div>

              <div style="font-size:0.83rem;color:#334155;line-height:1.5;margin-bottom:6px;">
                <strong>Lý do (${esc(r.reasonLabel)}):</strong> ${esc(r.reasonDetail)}
              </div>
              ${r.requestType === 'return_refund' ? `
                <div style="margin-top:8px;background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:9px 12px;font-size:0.8rem;color:#78350F;line-height:1.45;">
                  <div><strong>Hoàn tiền dự kiến:</strong> ${formatMoney(r.estimatedRefundAmount)}${r.allocatedDiscountAmount > 0 ? ` (đã trừ phân bổ voucher -${formatMoney(r.allocatedDiscountAmount)})` : ''}</div>
                  <div><strong>Kênh nhận tiền khách chọn:</strong> ${r.refundMethodPreference === 'vnpay_original' ? 'Hoàn về thẻ / tài khoản VNPAY gốc' : `Chuyển khoản ${esc(r.refundBankName)} • STK ${esc(r.refundAccountNumber)} • ${esc(r.refundAccountHolder)}`}</div>
                  ${r.refundStatus === 'refunded' ? `<div style="margin-top:4px;color:#065F46;font-weight:700;">Đã hoàn: ${formatMoney(r.refundAmount)} • ${esc(r.refundChannelLabel || '')}${r.refundTransactionRef ? ` • Mã GD: ${esc(r.refundTransactionRef)}` : ''}</div>` : ''}
                </div>
              ` : ''}
              ${imagesHtml}

              ${r.adminNote ? `<div style="margin-top:10px;background:#EFF6FF;border:1px solid #BFDBFE;color:#1E3A8A;padding:9px 12px;border-radius:8px;font-size:0.81rem;"><strong>Phản hồi CSKH:</strong> ${esc(r.adminNote)}</div>` : ''}
              ${r.rejectReason ? `<div style="margin-top:10px;background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;padding:9px 12px;border-radius:8px;font-size:0.81rem;"><strong>Lý do từ chối:</strong> ${esc(r.rejectReason)}</div>` : ''}
              ${r.resolutionNote ? `<div style="margin-top:10px;background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46;padding:9px 12px;border-radius:8px;font-size:0.81rem;"><strong>Kết quả xử lý:</strong> ${esc(r.resolutionNote)}</div>` : ''}

              <div style="margin-top:10px;font-size:0.74rem;color:#94A3B8;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;">
                <span>Gửi lúc: ${formatDate(r.createdAt)}</span>
                ${r.processedByName ? `<span>Xử lý bởi: ${esc(r.processedByName)}</span>` : ''}
              </div>
            </div>
          `;
        })
        .join('');
    }
  };

  document.addEventListener('mousedown', ev => {
    if (!state.bankDropdownOpen) return;
    const picker = document.getElementById('rmaBankPicker');
    if (!picker) return;
    const optBtn = ev.target && ev.target.closest ? ev.target.closest('#rmaBankDropdown [data-bank-name]') : null;
    if (optBtn) {
      ev.preventDefault();
      AtelierReturnModal.selectBank(optBtn.getAttribute('data-bank-name'));
      return;
    }
    if (!picker.contains(ev.target)) {
      AtelierReturnModal.closeBankDropdown();
    }
  });

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') {
      if (state.bankDropdownOpen) {
        AtelierReturnModal.closeBankDropdown();
        return;
      }
      const m = document.getElementById('atelierReturnModal');
      if (m && m.style.display === 'flex') AtelierReturnModal.close();
    }
  });

  window.AtelierReturnModal = AtelierReturnModal;
})();

