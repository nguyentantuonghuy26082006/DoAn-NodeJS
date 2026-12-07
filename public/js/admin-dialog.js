/**
 * ATELIER ADMIN DIALOG SYSTEM
 * Modern, clean, and legible modal alerts & confirms replacing native browser alert/confirm
 */

(function () {
  let activeOverlay = null;

  function ensureDialogDOM() {
    let overlay = document.getElementById('adminDialogOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'adminDialogOverlay';
      overlay.className = 'admin-dialog-overlay';
      overlay.innerHTML = `
        <div class="admin-dialog-card" id="adminDialogCard" role="dialog" aria-modal="true">
          <div class="admin-dialog-header">
            <div class="admin-dialog-icon-wrap" id="adminDialogIconWrap">
              <i id="adminDialogIcon" data-lucide="alert-circle" style="width: 26px; height: 26px;"></i>
            </div>
            <h3 class="admin-dialog-title" id="adminDialogTitle">Thông Báo</h3>
            <p class="admin-dialog-subtitle" id="adminDialogSubtitle" style="display: none;"></p>
          </div>
          <div class="admin-dialog-body" id="adminDialogBody">
            <!-- Highlight Box -->
            <div class="admin-dialog-highlight-box" id="adminDialogHighlightBox" style="display: none;">
              <div class="admin-dialog-item-info">
                <span class="admin-dialog-item-label" id="adminDialogItemLabel">ĐỐI TƯỢNG</span>
                <span class="admin-dialog-item-name" id="adminDialogItemName">---</span>
              </div>
              <div class="admin-dialog-badge" id="adminDialogBadge"></div>
            </div>
            <!-- Main Explanation Message -->
            <p class="admin-dialog-desc" id="adminDialogDesc"></p>
            <!-- Tips Box -->
            <div class="admin-dialog-tips-box" id="adminDialogTipsBox" style="display: none;">
              <i data-lucide="lightbulb" style="width: 16px; height: 16px; color: #D97706;"></i>
              <span id="adminDialogTipsText"></span>
            </div>
          </div>
          <div class="admin-dialog-footer" id="adminDialogFooter">
            <!-- Dynamic Buttons injected here -->
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
    }
    return overlay;
  }

  function closeDialog(result, resolveFn) {
    const overlay = document.getElementById('adminDialogOverlay');
    if (overlay) {
      overlay.classList.remove('active');
    }
    activeOverlay = null;
    document.removeEventListener('keydown', handleKeydown);
    if (typeof resolveFn === 'function') {
      resolveFn(result);
    }
  }

  let currentKeydownHandler = null;
  function handleKeydown(e) {
    if (currentKeydownHandler) currentKeydownHandler(e);
  }

  /**
   * Show beautiful, simple Alert Modal
   */
  window.showAdminAlert = function (options = {}) {
    return new Promise((resolve) => {
      const overlay = ensureDialogDOM();
      const type = options.type || 'danger'; // danger, warning, info, success
      const iconWrap = document.getElementById('adminDialogIconWrap');
      const iconEl = document.getElementById('adminDialogIcon');
      const titleEl = document.getElementById('adminDialogTitle');
      const subtitleEl = document.getElementById('adminDialogSubtitle');
      const highlightBox = document.getElementById('adminDialogHighlightBox');
      const itemLabelEl = document.getElementById('adminDialogItemLabel');
      const itemNameEl = document.getElementById('adminDialogItemName');
      const badgeEl = document.getElementById('adminDialogBadge');
      const descEl = document.getElementById('adminDialogDesc');
      const tipsBox = document.getElementById('adminDialogTipsBox');
      const tipsText = document.getElementById('adminDialogTipsText');
      const footerEl = document.getElementById('adminDialogFooter');

      // 1. Icon & Style
      iconWrap.className = `admin-dialog-icon-wrap type-${type}`;
      const defaultIcons = {
        danger: 'shield-alert',
        warning: 'alert-triangle',
        info: 'info',
        success: 'check-circle-2'
      };
      iconEl.setAttribute('data-lucide', options.icon || defaultIcons[type] || 'alert-circle');

      // 2. Title & Subtitle
      titleEl.textContent = options.title || 'Thông Báo Nghiệp Vụ';
      if (options.subtitle) {
        subtitleEl.textContent = options.subtitle;
        subtitleEl.style.display = 'block';
      } else {
        subtitleEl.style.display = 'none';
      }

      // 3. Highlight Item Box
      if (options.itemName) {
        highlightBox.style.display = 'flex';
        itemLabelEl.textContent = options.itemLabel || 'ĐỐI TƯỢNG';
        itemNameEl.textContent = options.itemName;

        if (options.badgeText) {
          badgeEl.style.display = 'inline-flex';
          badgeEl.className = `admin-dialog-badge badge-${options.badgeType || (type === 'danger' ? 'danger' : 'warning')}`;
          badgeEl.innerHTML = `<i data-lucide="${options.badgeIcon || (type === 'danger' ? 'package' : 'alert-circle')}" style="width: 13px; height: 13px;"></i> ${options.badgeText}`;
        } else {
          badgeEl.style.display = 'none';
        }
      } else {
        highlightBox.style.display = 'none';
      }

      // 4. Description Message
      descEl.textContent = options.message || '';

      // 5. Tips Box
      if (options.tips) {
        tipsBox.style.display = 'flex';
        tipsText.innerHTML = `<strong>Gợi ý nghiệp vụ:</strong> ${options.tips}`;
      } else {
        tipsBox.style.display = 'none';
      }

      // 6. Action Buttons
      footerEl.innerHTML = '';
      if (options.secondaryButton) {
        const secBtn = document.createElement('button');
        secBtn.type = 'button';
        secBtn.className = 'admin-dialog-btn admin-dialog-btn-cancel';
        secBtn.textContent = options.secondaryButton.text || 'Đóng';
        secBtn.onclick = () => {
          closeDialog(false, resolve);
          if (typeof options.secondaryButton.onClick === 'function') {
            options.secondaryButton.onClick();
          }
        };
        footerEl.appendChild(secBtn);
      }

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'admin-dialog-btn admin-dialog-btn-primary';
      mainBtn.textContent = options.buttonText || 'Đã hiểu';
      mainBtn.onclick = () => closeDialog(true, resolve);
      footerEl.appendChild(mainBtn);

      // Render Icons
      if (window.lucide) window.lucide.createIcons();

      // Keyboard handling
      currentKeydownHandler = (e) => {
        if (e.key === 'Escape' || e.key === 'Enter') {
          closeDialog(true, resolve);
        }
      };
      document.addEventListener('keydown', handleKeydown);

      // Show
      requestAnimationFrame(() => {
        overlay.classList.add('active');
        mainBtn.focus();
      });
    });
  };

  /**
   * Show beautiful, simple Confirm Modal
   */
  window.showAdminConfirm = function (options = {}) {
    return new Promise((resolve) => {
      const overlay = ensureDialogDOM();
      const type = options.type || 'warning'; // warning, danger, info
      const iconWrap = document.getElementById('adminDialogIconWrap');
      const iconEl = document.getElementById('adminDialogIcon');
      const titleEl = document.getElementById('adminDialogTitle');
      const subtitleEl = document.getElementById('adminDialogSubtitle');
      const highlightBox = document.getElementById('adminDialogHighlightBox');
      const itemLabelEl = document.getElementById('adminDialogItemLabel');
      const itemNameEl = document.getElementById('adminDialogItemName');
      const badgeEl = document.getElementById('adminDialogBadge');
      const descEl = document.getElementById('adminDialogDesc');
      const tipsBox = document.getElementById('adminDialogTipsBox');
      const tipsText = document.getElementById('adminDialogTipsText');
      const footerEl = document.getElementById('adminDialogFooter');

      // 1. Icon & Style
      iconWrap.className = `admin-dialog-icon-wrap type-${type}`;
      const defaultIcons = {
        danger: 'trash-2',
        warning: 'alert-triangle',
        info: 'help-circle'
      };
      iconEl.setAttribute('data-lucide', options.icon || defaultIcons[type] || 'alert-triangle');

      // 2. Title & Subtitle
      titleEl.textContent = options.title || 'Xác Nhận Thao Tác';
      if (options.subtitle) {
        subtitleEl.textContent = options.subtitle;
        subtitleEl.style.display = 'block';
      } else {
        subtitleEl.style.display = 'none';
      }

      // 3. Highlight Item Box
      if (options.itemName) {
        highlightBox.style.display = 'flex';
        itemLabelEl.textContent = options.itemLabel || 'ĐỐI TƯỢNG';
        itemNameEl.textContent = options.itemName;

        if (options.badgeText) {
          badgeEl.style.display = 'inline-flex';
          badgeEl.className = `admin-dialog-badge badge-${options.badgeType || (type === 'danger' ? 'danger' : 'warning')}`;
          badgeEl.innerHTML = `<i data-lucide="${options.badgeIcon || 'alert-circle'}" style="width: 13px; height: 13px;"></i> ${options.badgeText}`;
        } else {
          badgeEl.style.display = 'none';
        }
      } else {
        highlightBox.style.display = 'none';
      }

      // 4. Description Message
      descEl.innerHTML = options.message || '';

      // 5. Tips Box (if any notice)
      if (options.tips) {
        tipsBox.style.display = 'flex';
        tipsText.innerHTML = `<strong>Lưu ý:</strong> ${options.tips}`;
      } else {
        tipsBox.style.display = 'none';
      }

      // 6. Action Buttons
      footerEl.innerHTML = '';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'admin-dialog-btn admin-dialog-btn-cancel';
      cancelBtn.textContent = options.cancelText || 'Hủy bỏ';
      cancelBtn.onclick = () => closeDialog(false, resolve);
      footerEl.appendChild(cancelBtn);

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      const btnClass = type === 'danger' ? 'admin-dialog-btn-danger' : (type === 'warning' ? 'admin-dialog-btn-warning' : 'admin-dialog-btn-primary');
      confirmBtn.className = `admin-dialog-btn ${options.confirmButtonClass || btnClass}`;
      confirmBtn.innerHTML = options.confirmText || 'Xác nhận';
      confirmBtn.onclick = () => closeDialog(true, resolve);
      footerEl.appendChild(confirmBtn);

      // Render Icons
      if (window.lucide) window.lucide.createIcons();

      // Keyboard handling
      currentKeydownHandler = (e) => {
        if (e.key === 'Escape') closeDialog(false, resolve);
      };
      document.addEventListener('keydown', handleKeydown);

      // Show
      requestAnimationFrame(() => {
        overlay.classList.add('active');
        confirmBtn.focus();
      });
    });
  };
})();

