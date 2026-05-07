// ============================================
// content.js - Content Script (ISOLATED world)
// 桥接 injected.js 与 background.js
// ============================================

(function() {
  // 防止重复注入
  if (window.__apiHealthCheckerContent) return;
  window.__apiHealthCheckerContent = true;

  // 注入 injected.js 到页面的 MAIN world
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('injected.js');
  script.onload = function() {
    script.remove();
  };
  (document.head || document.documentElement).appendChild(script);

  // 监听来自 injected.js 的消息
  window.addEventListener('message', function(event) {
    if (event.source !== window) return;
    if (!event.data || event.data.source !== '__api_health_checker__') return;

    const type = event.data.type;
    const data = event.data.data;

    // 转发给 background.js
    chrome.runtime.sendMessage({
      type: type,
      data: data,
      pageUrl: window.location.href,
      pageOrigin: window.location.origin
    });
  });

  // 监听来自 background.js 的消息（用于重新测试）
  chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
    if (message.type === 'retest') {
      // 转发给 injected.js
      window.postMessage({
        source: '__api_health_checker__',
        type: 'retest',
        data: message.data
      }, '*');
      sendResponse({ ok: true });
    }
    return false;
  });
})();
