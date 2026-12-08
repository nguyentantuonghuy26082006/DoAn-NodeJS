/**
 * ATELIER LIVE 2-WAY CUSTOMER <-> ADMIN/CSKH SUPPORT CHAT WIDGET
 * Supports authenticated non-staff members & unauthenticated guests (httpOnly cookie scoped).
 */
(function () {
  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function getRoleBadgeLabel(role) {
    if (role === 'admin') return 'Quản Trị Viên';
    if (role === 'manager') return 'Quản Lý Cửa Hàng';
    return 'CSKH ATELIER';
  }

  function getSourcePage() {
    try {
      return `${window.location.pathname || '/'}${window.location.search || ''}`.slice(0, 180);
    } catch (e) {
      return '/';
    }
  }

  function makeClientRequestId() {
    return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const root = document.getElementById('atelierSupportWidget');
    if (!root) return;

    const toggleBtn = document.getElementById('atelierSupportToggle');
    const unreadBadge = document.getElementById('atelierSupportUnreadBadge');
    const panel = document.getElementById('atelierSupportPanel');
    const closeBtn = document.getElementById('atelierSupportClose');

    if (!toggleBtn || !panel) return;

    const isStaff = root.getAttribute('data-is-staff') === 'true';
    let isPanelOpen = false;

    function setPanelOpenBasic(open) {
      isPanelOpen = Boolean(open);
      panel.classList.toggle('is-open', isPanelOpen);
      panel.setAttribute('aria-hidden', isPanelOpen ? 'false' : 'true');
      toggleBtn.setAttribute('aria-expanded', isPanelOpen ? 'true' : 'false');
      if (isPanelOpen) {
        window.dispatchEvent(new CustomEvent('atelier:chat:open', { detail: { source: 'support' } }));
      }
    }

    let closeSupportPanel = () => setPanelOpenBasic(false);

    window.addEventListener('atelier:chat:open', ev => {
      if (ev && ev.detail && ev.detail.source === 'ai' && isPanelOpen) {
        closeSupportPanel();
      }
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', () => closeSupportPanel());
    }

    const outsideEvent = window.PointerEvent ? 'pointerdown' : 'mousedown';
    document.addEventListener(outsideEvent, e => {
      if (!isPanelOpen) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const insidePanel = path.includes(panel) || panel.contains(e.target);
      const insideToggle = path.includes(toggleBtn) || toggleBtn.contains(e.target);
      if (!insidePanel && !insideToggle) {
        closeSupportPanel();
      }
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && isPanelOpen) {
        closeSupportPanel();
      }
    });

    if (isStaff) {
      toggleBtn.addEventListener('click', () => setPanelOpenBasic(!isPanelOpen));
      return;
    }

    const newBtn = document.getElementById('atelierSupportNewBtn');
    const headerSub = document.getElementById('atelierSupportHeaderSub');
    const netBannerEl = document.getElementById('atelierSupportNetBanner');

    const guestSetupEl = document.getElementById('atelierSupportGuestSetup');
    const guestForm = document.getElementById('atelierSupportGuestForm');
    const guestNameEl = document.getElementById('atelierSupportGuestName');
    const guestContactEl = document.getElementById('atelierSupportGuestContact');
    const guestMsgEl = document.getElementById('atelierSupportGuestMsg');
    const guestSubmitBtn = document.getElementById('atelierSupportGuestSubmit');

    const threadWrapEl = document.getElementById('atelierSupportThreadWrap');
    const statusBannerEl = document.getElementById('atelierSupportStatusBanner');
    const loadOlderWrapEl = document.getElementById('atelierSupportLoadOlderWrap');
    const loadOlderBtn = document.getElementById('atelierSupportLoadOlderBtn');
    const messagesEl = document.getElementById('atelierSupportMessages');
    const msgForm = document.getElementById('atelierSupportForm');
    const msgInput = document.getElementById('atelierSupportInput');
    const sendBtn = document.getElementById('atelierSupportSend');

    if (!messagesEl || !msgForm || !msgInput) return;

    let sessionState = {
      isAuthenticated: root.getAttribute('data-is-auth') === 'true',
      isStaff: false,
      hasSession: false,
      conversation: null
    };
    let isBusy = false;
    let isLoadingOlder = false;
    let pollTimer = null;
    let lastRenderedSig = '';
    let consecutivePollErrors = 0;
    let isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

    let loadedConvId = null;
    let loadedMessages = [];
    let loadedHasMoreMessages = false;
    let loadedOldestMessageId = '';

    let pendingGuestStartReqId = '';
    let pendingMsgReqId = '';

    function updateNetBanner(msg) {
      if (!netBannerEl) return;
      if (!msg) {
        netBannerEl.style.display = 'none';
        netBannerEl.textContent = '';
      } else {
        netBannerEl.textContent = msg;
        netBannerEl.style.display = 'block';
      }
    }

    if (isOffline) {
      updateNetBanner('Bạn đang ngoại tuyến — tin nhắn sẽ không thể gửi cho đến khi có mạng.');
    }

    function updateUnreadBadge(count) {
      if (!unreadBadge) return;
      const n = Math.max(0, Number(count) || 0);
      if (n > 0 && (!isPanelOpen || document.hidden)) {
        unreadBadge.textContent = n > 9 ? '9+' : String(n);
        unreadBadge.style.display = 'inline-flex';
      } else {
        unreadBadge.style.display = 'none';
      }
    }

    function mergeConversationMessages(conv, { prependOlder = false } = {}) {
      if (!conv) {
        loadedConvId = null;
        loadedMessages = [];
        loadedHasMoreMessages = false;
        loadedOldestMessageId = '';
        return;
      }

      const incoming = Array.isArray(conv.messages) ? conv.messages : [];
      if (loadedConvId !== conv.id) {
        loadedConvId = conv.id;
        loadedMessages = incoming.slice();
        loadedHasMoreMessages = Boolean(conv.hasMoreMessages);
        loadedOldestMessageId = conv.oldestMessageId || (loadedMessages[0]?.id || '');
        return;
      }

      if (prependOlder) {
        const existingIds = new Set(loadedMessages.map(m => m.id));
        const olderToPrepend = incoming.filter(m => !existingIds.has(m.id));
        loadedMessages = [...olderToPrepend, ...loadedMessages];
        loadedHasMoreMessages = Boolean(conv.hasMoreMessages);
        loadedOldestMessageId = conv.oldestMessageId || (loadedMessages[0]?.id || '');
        return;
      }

      // Polling / send update: keep already-loaded older messages and merge newer messages in order
      const byId = new Map(loadedMessages.map(m => [m.id, m]));
      for (const m of incoming) {
        byId.set(m.id, m);
      }
      loadedMessages = Array.from(byId.values()).sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      if (loadedMessages.length <= incoming.length) {
        loadedHasMoreMessages = Boolean(conv.hasMoreMessages);
        loadedOldestMessageId = conv.oldestMessageId || (loadedMessages[0]?.id || '');
      } else {
        loadedOldestMessageId = loadedMessages[0]?.id || '';
      }
    }

    function renderThread(conv, { preserveScroll = false } = {}) {
      const msgs = loadedMessages;
      const sig = `${conv ? conv.id : 'none'}:${conv ? conv.status : 'new'}:${msgs.length}:${msgs[0]?.id || ''}:${msgs[msgs.length - 1]?.id || ''}:${loadedHasMoreMessages}`;
      if (sig === lastRenderedSig) return;

      const prevScrollHeight = messagesEl.scrollHeight;
      const prevScrollTop = messagesEl.scrollTop;
      lastRenderedSig = sig;

      if (loadOlderWrapEl) {
        loadOlderWrapEl.style.display = loadedHasMoreMessages ? 'flex' : 'none';
      }

      if (statusBannerEl) {
        if (conv && conv.status === 'locked') {
          statusBannerEl.className = 'atelier-support-status-banner is-locked';
          statusBannerEl.textContent =
            'Cuộc trò chuyện này đã bị Quản trị viên khóa hẳn. Bạn không thể gửi thêm tin nhắn.';
          statusBannerEl.style.display = 'block';
        } else if (conv && conv.status === 'closed') {
          statusBannerEl.className = 'atelier-support-status-banner is-closed';
          statusBannerEl.textContent =
            'Phiên hỗ trợ đã hoàn tất. Bạn vẫn có thể nhắn tin để mở lại cuộc trò chuyện.';
          statusBannerEl.style.display = 'block';
        } else if (conv && conv.status === 'pending') {
          statusBannerEl.className = 'atelier-support-status-banner is-pending';
          statusBannerEl.textContent =
            'Yêu cầu của bạn đang ở hàng chờ CSKH. Nhân viên ATELIER sẽ tiếp nhận và phản hồi sớm nhất trong giờ làm việc.';
          statusBannerEl.style.display = 'block';
        } else if (conv && conv.status === 'open') {
          statusBannerEl.className = 'atelier-support-status-banner is-assigned';
          statusBannerEl.textContent = 'Đội ngũ CSKH ATELIER đang hỗ trợ bạn.';
          statusBannerEl.style.display = 'block';
        } else {
          statusBannerEl.style.display = 'none';
        }
      }

      if (msgs.length === 0) {
        messagesEl.innerHTML = [
          '<div class="atelier-chat-msg system">',
          '  <div class="atelier-support-system-pill">Nhắn tin trực tiếp cho đội ngũ CSKH ATELIER bên dưới nhé!</div>',
          '</div>'
        ].join('');
        return;
      }

      messagesEl.innerHTML = msgs
        .map(m => {
          const textHtml = escapeHtml(m.text).replace(/\n/g, '<br>');
          const timeStr = formatTime(m.createdAt);
          if (m.senderType === 'system') {
            return `
              <div class="atelier-chat-msg system">
                <div class="atelier-support-system-pill">${textHtml}</div>
              </div>
            `;
          }
          if (m.senderType === 'customer') {
            return `
              <div class="atelier-chat-msg user">
                <div class="atelier-chat-bubble">${textHtml}</div>
                <div class="atelier-support-msg-time">${escapeHtml(timeStr)}</div>
              </div>
            `;
          }
          const staffLabel = escapeHtml(m.senderName || 'CSKH ATELIER');
          const roleLabel = escapeHtml(getRoleBadgeLabel(m.senderRole));
          return `
            <div class="atelier-chat-msg assistant">
              <div class="atelier-support-sender-meta">
                <strong>${staffLabel}</strong>
                <span>${roleLabel}</span>
              </div>
              <div class="atelier-chat-bubble">${textHtml}</div>
              <div class="atelier-support-msg-time">${escapeHtml(timeStr)}</div>
            </div>
          `;
        })
        .join('');

      if (preserveScroll) {
        const delta = messagesEl.scrollHeight - prevScrollHeight;
        messagesEl.scrollTop = Math.max(0, prevScrollTop + delta);
      } else {
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }
    }

    function syncUI({ preserveScroll = false } = {}) {
      const conv = sessionState.conversation;
      const isAuth = Boolean(sessionState.isAuthenticated);
      const isLocked = Boolean(conv && conv.status === 'locked');
      const showThread = isAuth || Boolean(conv);

      if (guestSetupEl) guestSetupEl.style.display = showThread ? 'none' : 'flex';
      if (threadWrapEl) threadWrapEl.style.display = showThread ? 'flex' : 'none';
      if (newBtn) newBtn.style.display = !isAuth && conv && !isLocked ? 'inline-flex' : 'none';

      if (headerSub && !isAuth && conv && conv.customerName) {
        headerSub.innerHTML = `<span class="status-dot online"></span>Khách: ${escapeHtml(conv.customerName)}`;
      } else if (headerSub && !isAuth) {
        headerSub.innerHTML = `<span class="status-dot guest"></span>Nhắn tin trực tiếp với Shop`;
      }

      msgForm.classList.toggle('is-locked', isLocked);
      msgInput.disabled = isLocked;
      if (sendBtn) sendBtn.disabled = isLocked || isBusy;
      if (isLocked) {
        msgInput.value = '';
        msgInput.placeholder = 'Cuộc trò chuyện đã bị khóa bởi Quản trị viên';
      } else {
        msgInput.placeholder = 'Nhắn tin trực tiếp cho Shop...';
      }

      if (showThread) {
        renderThread(conv, { preserveScroll });
      }

      updateUnreadBadge(conv ? conv.unreadByCustomer : 0);
    }

    async function markAsReadIfNeeded() {
      const conv = sessionState.conversation;
      if (!isPanelOpen || document.hidden || !conv || !(Number(conv.unreadByCustomer) > 0)) return;
      const latestMsg = loadedMessages[loadedMessages.length - 1];
      const lastSeenMessageId = latestMsg && latestMsg.id ? latestMsg.id : '';
      try {
        const res = await fetch('/api/support-chat/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lastSeenMessageId })
        });
        const payload = await res.json();
        if (res.ok && payload.success && payload.data) {
          sessionState.conversation = payload.data.conversation;
          updateUnreadBadge(payload.data.conversation ? payload.data.conversation.unreadByCustomer : 0);
        }
      } catch (e) {
        console.warn('[SupportChat] Không thể cập nhật trạng thái đã đọc:', e);
      }
    }

    async function fetchSession({ markRead = false } = {}) {
      try {
        const res = await fetch('/api/support-chat/session?messageLimit=50', { cache: 'no-store' });
        const payload = await res.json();
        if (!res.ok || !payload.success || !payload.data) {
          consecutivePollErrors++;
          if (consecutivePollErrors >= 2) {
            updateNetBanner('Mất kết nối máy chủ CSKH — đang tự động thử kết nối lại...');
          }
          return;
        }
        consecutivePollErrors = 0;
        isOffline = false;
        updateNetBanner('');

        sessionState = payload.data;
        mergeConversationMessages(sessionState.conversation, { prependOlder: false });
        syncUI();
        if (markRead) {
          await markAsReadIfNeeded();
        }
      } catch (e) {
        consecutivePollErrors++;
        if (consecutivePollErrors >= 2 || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
          updateNetBanner('Không thể kết nối máy chủ — đang thử lại...');
        }
      }
    }

    function schedulePoll() {
      if (pollTimer) clearInterval(pollTimer);
      const intervalMs = isPanelOpen ? 2500 : 12000;
      pollTimer = setInterval(() => {
        if (document.hidden) return;
        fetchSession({ markRead: isPanelOpen });
      }, intervalMs);
    }

    function setPanelOpen(open) {
      setPanelOpenBasic(open);
      if (isPanelOpen) {
        fetchSession({ markRead: true });
        setTimeout(() => {
          if (threadWrapEl && threadWrapEl.style.display !== 'none') {
            msgInput.focus();
            messagesEl.scrollTop = messagesEl.scrollHeight;
          } else if (guestNameEl) {
            guestNameEl.focus();
          }
        }, 120);
      }
      schedulePoll();
    }

    closeSupportPanel = () => setPanelOpen(false);

    toggleBtn.addEventListener('click', () => setPanelOpen(!isPanelOpen));

    window.addEventListener('offline', () => {
      isOffline = true;
      updateNetBanner('Bạn đang ngoại tuyến — kiểm tra kết nối mạng để tiếp tục trò chuyện.');
    });

    window.addEventListener('online', () => {
      isOffline = false;
      consecutivePollErrors = 0;
      updateNetBanner('');
      fetchSession({ markRead: isPanelOpen });
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isPanelOpen) {
        fetchSession({ markRead: true });
      }
    });

    if (loadOlderBtn) {
      loadOlderBtn.addEventListener('click', async () => {
        if (isLoadingOlder || !loadedOldestMessageId) return;
        isLoadingOlder = true;
        loadOlderBtn.disabled = true;
        loadOlderBtn.textContent = 'Đang tải tin nhắn cũ...';
        try {
          const url = `/api/support-chat/session?beforeMessageId=${encodeURIComponent(loadedOldestMessageId)}&messageLimit=50`;
          const res = await fetch(url, { cache: 'no-store' });
          const payload = await res.json();
          if (res.ok && payload.success && payload.data && payload.data.conversation) {
            mergeConversationMessages(payload.data.conversation, { prependOlder: true });
            lastRenderedSig = '';
            syncUI({ preserveScroll: true });
          } else if (typeof showToast === 'function') {
            showToast((payload && payload.message) || 'Không tải được tin nhắn cũ hơn.', 'error');
          }
        } catch (e) {
          if (typeof showToast === 'function') {
            showToast('Lỗi kết nối khi tải tin nhắn cũ hơn.', 'error');
          }
        } finally {
          isLoadingOlder = false;
          loadOlderBtn.disabled = false;
          loadOlderBtn.textContent = 'Tải tin nhắn cũ hơn';
        }
      });
    }

    if (newBtn) {
      newBtn.addEventListener('click', async () => {
        if (isBusy) return;
        if (sessionState.conversation && sessionState.conversation.status === 'locked') {
          if (typeof showToast === 'function') {
            showToast('Phiên trò chuyện đang bị khóa nên không thể tạo phiên mới.', 'error');
          }
          return;
        }
        const ok = confirm(
          'Bạn có chắc muốn kết thúc phiên hiện tại để bắt đầu cuộc trò chuyện mới? Lịch sử phiên hiện tại sẽ không còn hiển thị trên trình duyệt này.'
        );
        if (!ok) return;

        isBusy = true;
        try {
          const res = await fetch('/api/support-chat/guest/reset', { method: 'POST' });
          const payload = await res.json().catch(() => ({}));
          if (res.ok && payload.success) {
            sessionState.conversation = null;
            sessionState.hasSession = false;
            loadedConvId = null;
            loadedMessages = [];
            loadedHasMoreMessages = false;
            loadedOldestMessageId = '';
            pendingGuestStartReqId = '';
            lastRenderedSig = '';
            if (guestForm) guestForm.reset();
            syncUI();
            if (guestNameEl) guestNameEl.focus();
          } else {
            if (typeof showToast === 'function') {
              showToast((payload && payload.message) || 'Không thể đặt lại phiên trò chuyện.', 'error');
            }
            await fetchSession({ markRead: false });
          }
        } catch (e) {
          if (typeof showToast === 'function') {
            showToast('Lỗi kết nối máy chủ khi đặt lại phiên chat.', 'error');
          }
        } finally {
          isBusy = false;
        }
      });
    }

    [guestNameEl, guestContactEl, guestMsgEl].forEach(el => {
      if (el) {
        el.addEventListener('input', () => {
          pendingGuestStartReqId = '';
        });
      }
    });

    msgInput.addEventListener('input', () => {
      pendingMsgReqId = '';
    });

    if (guestForm) {
      guestForm.addEventListener('submit', async ev => {
        ev.preventDefault();
        if (isBusy) return;
        const name = (guestNameEl?.value || '').trim();
        const contact = (guestContactEl?.value || '').trim();
        const initialMessage = (guestMsgEl?.value || '').trim();
        if (name.length < 2 || !initialMessage) return;

        if (!pendingGuestStartReqId) {
          pendingGuestStartReqId = makeClientRequestId();
        }

        isBusy = true;
        if (guestSubmitBtn) guestSubmitBtn.disabled = true;
        try {
          const res = await fetch('/api/support-chat/guest/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name,
              contact,
              initialMessage,
              sourcePage: getSourcePage(),
              clientRequestId: pendingGuestStartReqId
            })
          });
          const payload = await res.json();
          if (res.ok && payload.success && payload.data) {
            pendingGuestStartReqId = '';
            consecutivePollErrors = 0;
            updateNetBanner('');
            sessionState.conversation = payload.data.conversation;
            sessionState.hasSession = true;
            loadedConvId = null;
            mergeConversationMessages(sessionState.conversation);
            lastRenderedSig = '';
            syncUI();
            if (window.lucide) window.lucide.createIcons();
            msgInput.focus();
          } else {
            if (res.status === 403) {
              pendingGuestStartReqId = '';
              await fetchSession({ markRead: false });
            }
            if (typeof showToast === 'function') {
              showToast((payload && payload.message) || 'Không thể bắt đầu trò chuyện.', 'error');
            }
          }
        } catch (e) {
          updateNetBanner('Mất kết nối máy chủ — bạn có thể bấm gửi lại để thử tiếp.');
          if (typeof showToast === 'function') {
            showToast('Lỗi kết nối máy chủ.', 'error');
          }
        } finally {
          isBusy = false;
          if (guestSubmitBtn) guestSubmitBtn.disabled = false;
        }
      });
    }

    msgForm.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (isBusy) return;
      if (sessionState.conversation && sessionState.conversation.status === 'locked') {
        return;
      }
      const text = (msgInput.value || '').trim();
      if (!text) return;

      if (!pendingMsgReqId) {
        pendingMsgReqId = makeClientRequestId();
      }

      isBusy = true;
      if (sendBtn) sendBtn.disabled = true;
      msgInput.value = '';
      try {
        const res = await fetch('/api/support-chat/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            sourcePage: getSourcePage(),
            clientRequestId: pendingMsgReqId
          })
        });
        const payload = await res.json();
        if (res.ok && payload.success && payload.data) {
          pendingMsgReqId = '';
          consecutivePollErrors = 0;
          updateNetBanner('');
          sessionState.conversation = payload.data.conversation;
          sessionState.hasSession = true;
          mergeConversationMessages(sessionState.conversation);
          syncUI();
        } else {
          if (res.status === 403) {
            pendingMsgReqId = '';
            await fetchSession({ markRead: false });
          } else {
            msgInput.value = text;
          }
          if (typeof showToast === 'function') {
            showToast((payload && payload.message) || 'Không thể gửi tin nhắn.', 'error');
          }
        }
      } catch (e) {
        msgInput.value = text;
        updateNetBanner('Mất kết nối máy chủ — tin nhắn chưa được gửi.');
        if (typeof showToast === 'function') {
          showToast('Lỗi kết nối máy chủ.', 'error');
        }
      } finally {
        isBusy = false;
        if (sendBtn) sendBtn.disabled = Boolean(sessionState.conversation && sessionState.conversation.status === 'locked');
        msgInput.focus();
      }
    });

    fetchSession({ markRead: false });
    schedulePoll();
  });
})();
