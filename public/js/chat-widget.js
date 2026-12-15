/**
 * ATELIER AI CHATBOT WIDGET CLIENT
 * Strict per-account sessionStorage isolation & automatic cleanup on logout/account switch.
 */
(function () {
  const HISTORY_PREFIX = 'atelier_chat_history_';
  const ACTIVE_UID_KEY = 'atelier_chat_active_uid';
  const MAX_STORED_TURNS = 20;

  function clearAllAccountChatHistories() {
    try {
      const keysToRemove = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);
        if (key && (key.startsWith(HISTORY_PREFIX) || key === ACTIVE_UID_KEY)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach(k => sessionStorage.removeItem(k));
    } catch (e) {}
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isSafeChatHref(rawUrl) {
    const decoded = String(rawUrl || '')
      .replace(/&amp;/g, '&')
      .trim();
    return /^(\/(?:blog|lookbook|contact|shop|product|track-order|compare)(?:\/[a-zA-Z0-9_%-]*)*(?:\?[a-zA-Z0-9_=&%.,-]+)?|https:\/\/maps\.google\.com\/\?q=[a-zA-Z0-9%._+,-]+)$/.test(
      decoded
    );
  }

  function makeSafeChatAnchor(labelHtml, rawUrl) {
    const cleanHref = String(rawUrl || '')
      .replace(/&amp;/g, '&')
      .trim();
    const isExternal = /^https:\/\//i.test(cleanHref);
    const safeHrefAttr = escapeHtml(cleanHref);
    const extraAttrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a class="atelier-chat-link" href="${safeHrefAttr}"${extraAttrs}>${labelHtml}</a>`;
  }

  function formatSafeAssistantText(text) {
    let html = escapeHtml(text);
    const linkTokens = [];
    const reserveLink = (labelHtml, url) => {
      const idx = linkTokens.length;
      linkTokens.push(makeSafeChatAnchor(labelHtml, url));
      return `@@ATELIER_CHAT_LINK_${idx}@@`;
    };

    // 1. Markdown links [label](url) strictly matching allowlist
    html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (full, label, url) => {
      if (!isSafeChatHref(url)) return full;
      return reserveLink(label, url);
    });

    // 2. Bare Google Maps links & public /blog/<slug> or /lookbook paths
    html = html.replace(/(https:\/\/maps\.google\.com\/\?q=[a-zA-Z0-9%._+,-]+)/g, url => {
      if (!isSafeChatHref(url)) return url;
      return reserveLink('Xem Google Maps ↗', url);
    });
    html = html.replace(/(^|[\s(>])(\/(?:blog\/[a-zA-Z0-9_-]+|lookbook))(?=$|[\s).,!?:;<])/g, (full, pre, path) => {
      if (!isSafeChatHref(path)) return full;
      return `${pre}${reserveLink(path, path)}`;
    });

    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/\n/g, '<br>');
    html = html.replace(/@@ATELIER_CHAT_LINK_(\d+)@@/g, (_, idx) => linkTokens[Number(idx)] || '');
    return html;
  }

  if (typeof window !== 'undefined') {
    window.__atelierFormatChatText = formatSafeAssistantText;
  }

  function formatVnd(amount) {
    return `${new Intl.NumberFormat('vi-VN').format(Math.round(Number(amount) || 0))}đ`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const widget = document.getElementById('atelierChatWidget');
    if (!widget) return;

    const toggleBtn = document.getElementById('atelierChatToggle');
    const panel = document.getElementById('atelierChatPanel');
    const closeBtn = document.getElementById('atelierChatClose');
    const resetBtn = document.getElementById('atelierChatReset');
    const messagesEl = document.getElementById('atelierChatMessages');
    const quickPromptsEl = document.getElementById('atelierChatQuickPrompts');
    const formEl = document.getElementById('atelierChatForm');
    const inputEl = document.getElementById('atelierChatInput');
    const sendBtn = document.getElementById('atelierChatSend');

    if (!toggleBtn || !panel || !messagesEl || !formEl || !inputEl) return;

    // 1. Strict Per-Account Session Isolation (same rule as Cart)
    const activeUid = String(window.__ATELIER_USER_ID__ || '').trim() || 'guest';
    try {
      const prevUid = sessionStorage.getItem(ACTIVE_UID_KEY);
      const urlParams = new URLSearchParams(window.location.search);
      if ((prevUid && prevUid !== activeUid) || urlParams.get('logged_out') === '1') {
        clearAllAccountChatHistories();
      }
      sessionStorage.setItem(ACTIVE_UID_KEY, activeUid);
    } catch (e) {}

    // Clear all chat histories right before logging out
    document.querySelectorAll('a[href="/logout"]').forEach(link => {
      link.addEventListener('click', () => {
        clearAllAccountChatHistories();
      });
    });

    const storageKey = `${HISTORY_PREFIX}${activeUid}`;
    const welcomeText =
      widget.getAttribute('data-welcome') ||
      'Xin chào! Mình là Trợ lý ATELIER. Mình có thể hỗ trợ gì cho bạn hôm nay?';

    let defaultPrompts = [];
    try {
      const parsedPrompts = JSON.parse(widget.getAttribute('data-quick-prompts') || '[]');
      if (Array.isArray(parsedPrompts)) defaultPrompts = parsedPrompts;
    } catch (e) {}

    let turns = [];
    let isSending = false;

    function loadTurns() {
      try {
        const raw = sessionStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            turns = parsed.slice(-MAX_STORED_TURNS);
            return;
          }
        }
      } catch (e) {}
      turns = [
        {
          role: 'assistant',
          isWelcome: true,
          text: welcomeText,
          products: [],
          suggestedQuestions: defaultPrompts.slice(0, 3)
        }
      ];
    }

    function collectPageContext() {
      try {
        const pathname = String(window.location.pathname || '').slice(0, 120);
        const params = new URLSearchParams(window.location.search || '');
        const categorySlug = String(params.get('category') || '').trim().slice(0, 80);
        const isSaleFilter = params.get('isSale') === 'true';
        const prodMatch = pathname.match(/^\/product\/([a-zA-Z0-9_-]{1,120})/);
        const productSlug = prodMatch ? prodMatch[1] : '';
        return { pathname, categorySlug, productSlug, isSaleFilter };
      } catch (e) {
        return null;
      }
    }

    function saveTurns() {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(turns.slice(-MAX_STORED_TURNS)));
      } catch (e) {}
    }

    function renderQuickPrompts(prompts) {
      if (!quickPromptsEl) return;
      const list = Array.isArray(prompts) && prompts.length > 0 ? prompts : defaultPrompts;
      quickPromptsEl.innerHTML = '';
      list.slice(0, 4).forEach(q => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'atelier-chat-chip';
        btn.textContent = q;
        btn.addEventListener('click', () => {
          if (isSending) return;
          submitQuestion(q);
        });
        quickPromptsEl.appendChild(btn);
      });
    }

    function buildProductCardsHtml(products) {
      if (!Array.isArray(products) || products.length === 0) return '';
      const cardsHtml = products
        .map(p => {
          const safeUrl = escapeHtml(p.url || `/product/${p.slug || ''}`);
          const safeImg = escapeHtml(p.image || '/images/placeholder.jpg');
          const safeName = escapeHtml(p.name || 'Sản phẩm ATELIER');
          const colorLabel =
            p.selectedColor && (p.selectedColor.shortName || p.selectedColor.name)
              ? escapeHtml(p.selectedColor.shortName || p.selectedColor.name)
              : '';
          const sizeLabel =
            p.selectedSize && p.selectedSize.name
              ? escapeHtml(p.selectedSize.name)
              : '';
          const variantParts = [];
          if (colorLabel) variantParts.push(`Màu: ${colorLabel}`);
          if (sizeLabel) variantParts.push(`Size: ${sizeLabel}`);
          const colorPillHtml = variantParts.length > 0
            ? `<div class="atelier-chat-product-color-pill">${variantParts.join(' • ')}</div>`
            : '';
          const priceHtml = `<span class="atelier-chat-product-price">${formatVnd(p.price)}</span>`;
          const oldHtml =
            p.originalPrice && Number(p.originalPrice) > Number(p.price)
              ? `<span class="atelier-chat-product-old">${formatVnd(p.originalPrice)}</span>`
              : '';
          return `
            <a class="atelier-chat-product-card" href="${safeUrl}">
              <img class="atelier-chat-product-thumb" src="${safeImg}" alt="${safeName}" loading="lazy" onerror="this.onerror=null;this.src='/images/placeholder.jpg';" />
              <div class="atelier-chat-product-info">
                <div class="atelier-chat-product-name">${safeName}</div>
                ${colorPillHtml}
                <div class="atelier-chat-product-meta">${priceHtml}${oldHtml}</div>
              </div>
              <span class="atelier-chat-product-arrow" aria-hidden="true">
                <i data-lucide="chevron-right" style="width:15px;height:15px;"></i>
              </span>
            </a>
          `;
        })
        .join('');
      return `<div class="atelier-chat-products">${cardsHtml}</div>`;
    }

    function renderMessages(showTyping = false) {
      messagesEl.innerHTML = '';
      let latestSuggestions = defaultPrompts;

      turns.forEach(turn => {
        const msgWrap = document.createElement('div');
        msgWrap.className = `atelier-chat-msg ${turn.role === 'user' ? 'user' : 'assistant'}`;

        const bubble = document.createElement('div');
        bubble.className = 'atelier-chat-bubble';
        bubble.innerHTML =
          turn.role === 'user' ? escapeHtml(turn.text).replace(/\n/g, '<br>') : formatSafeAssistantText(turn.text);
        msgWrap.appendChild(bubble);

        if (turn.role === 'assistant' && Array.isArray(turn.products) && turn.products.length > 0) {
          const prodContainer = document.createElement('div');
          prodContainer.innerHTML = buildProductCardsHtml(turn.products);
          if (prodContainer.firstElementChild) {
            msgWrap.appendChild(prodContainer.firstElementChild);
          }
        }

        if (
          turn.role === 'assistant' &&
          Array.isArray(turn.suggestedQuestions) &&
          turn.suggestedQuestions.length > 0
        ) {
          latestSuggestions = turn.suggestedQuestions;
        }

        messagesEl.appendChild(msgWrap);
      });

      if (showTyping) {
        const typingWrap = document.createElement('div');
        typingWrap.className = 'atelier-chat-msg assistant';
        typingWrap.innerHTML = '<div class="atelier-chat-typing"><span></span><span></span><span></span></div>';
        messagesEl.appendChild(typingWrap);
      }

      renderQuickPrompts(latestSuggestions);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      if (window.lucide) window.lucide.createIcons();
    }

    function setPanelOpen(open) {
      panel.classList.toggle('is-open', open);
      panel.setAttribute('aria-hidden', open ? 'false' : 'true');
      toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        window.dispatchEvent(new CustomEvent('atelier:chat:open', { detail: { source: 'ai' } }));
        setTimeout(() => {
          inputEl.focus();
          messagesEl.scrollTop = messagesEl.scrollHeight;
        }, 120);
      }
    }

    window.addEventListener('atelier:chat:open', ev => {
      if (ev && ev.detail && ev.detail.source === 'support' && panel.classList.contains('is-open')) {
        setPanelOpen(false);
      }
    });

    async function submitQuestion(rawText) {
      const clean = String(rawText || '').trim().slice(0, 500);
      if (!clean || isSending) return;

      isSending = true;
      sendBtn.disabled = true;
      inputEl.value = '';

      const historySnapshot = turns
        .filter(t => !t.isWelcome)
        .slice(-10)
        .map(t => ({
          role: t.role === 'assistant' ? 'assistant' : 'user',
          text: String(t.text || '').slice(0, 600),
          products:
            t.role === 'assistant' && Array.isArray(t.products)
              ? t.products
                  .slice(0, 3)
                  .map(p => ({ id: String(p.id || ''), name: String(p.name || '') }))
                  .filter(p => p.name)
              : []
        }));

      turns.push({ role: 'user', text: clean });
      saveTurns();
      renderMessages(true);

      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: clean,
            history: historySnapshot,
            pageContext: collectPageContext()
          })
        });
        const payload = await res.json();

        if (!res.ok || !payload || !payload.success || !payload.data) {
          const errMsg =
            (payload && payload.message) ||
            (res.status === 429
              ? 'Bạn gửi tin nhắn hơi nhanh, vui lòng thử lại sau ít giây nhé.'
              : 'Xin lỗi, trợ lý đang tạm bận. Bạn vui lòng thử lại sau ít phút.');
          turns.push({
            role: 'assistant',
            text: errMsg,
            products: [],
            suggestedQuestions: defaultPrompts.slice(0, 3)
          });
        } else {
          turns.push({
            role: 'assistant',
            text: payload.data.reply || 'Cảm ơn bạn đã nhắn tin với ATELIER.',
            products: Array.isArray(payload.data.products) ? payload.data.products : [],
            suggestedQuestions: Array.isArray(payload.data.suggestedQuestions)
              ? payload.data.suggestedQuestions
              : defaultPrompts.slice(0, 3)
          });
        }
      } catch (err) {
        turns.push({
          role: 'assistant',
          text: 'Không thể kết nối máy chủ ATELIER lúc này. Bạn vui lòng kiểm tra lại mạng và thử lại nhé.',
          products: [],
          suggestedQuestions: defaultPrompts.slice(0, 3)
        });
      } finally {
        isSending = false;
        sendBtn.disabled = false;
        saveTurns();
        renderMessages(false);
        inputEl.focus();
      }
    }

    toggleBtn.addEventListener('click', () => {
      const isOpen = panel.classList.contains('is-open');
      setPanelOpen(!isOpen);
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', () => setPanelOpen(false));
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        turns = [
          {
            role: 'assistant',
            isWelcome: true,
            text: welcomeText,
            products: [],
            suggestedQuestions: defaultPrompts.slice(0, 3)
          }
        ];
        saveTurns();
        renderMessages(false);
      });
    }

    formEl.addEventListener('submit', e => {
      e.preventDefault();
      submitQuestion(inputEl.value);
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && panel.classList.contains('is-open')) {
        setPanelOpen(false);
      }
    });

    const outsideEvent = window.PointerEvent ? 'pointerdown' : 'mousedown';
    document.addEventListener(outsideEvent, e => {
      if (!panel.classList.contains('is-open')) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const insidePanel = path.includes(panel) || panel.contains(e.target);
      const insideToggle = path.includes(toggleBtn) || toggleBtn.contains(e.target);
      if (!insidePanel && !insideToggle) {
        setPanelOpen(false);
      }
    });

    loadTurns();
    renderMessages(false);
  });
})();

