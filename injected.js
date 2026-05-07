// ============================================
// injected.js - 注入到页面 MAIN world
// 拦截 fetch 和 XMLHttpRequest
// ============================================

(function() {
  // 防止重复注入
  if (window.__apiHealthCheckerInjected) return;
  window.__apiHealthCheckerInjected = true;

  // 生成唯一ID
  function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
  }

  // 截断响应体，避免数据过大
  function truncateBody(body, maxLen) {
    maxLen = maxLen || 50000;
    if (!body) return body;
    if (typeof body === 'string' && body.length > maxLen) {
      return body.substring(0, maxLen) + '\n... [已截断，原始长度: ' + body.length + ']';
    }
    return body;
  }

  // 获取响应体的文本
  function getResponseText(response) {
    try {
      if (response instanceof Response) {
        // fetch Response 对象 - 克隆后读取
        const clone = response.clone();
        return clone.text().catch(function() { return '[无法读取响应体]'; });
      }
      return Promise.resolve(typeof response === 'string' ? response : JSON.stringify(response));
    } catch (e) {
      return Promise.resolve('[无法读取响应体]');
    }
  }

  // 发送消息给 content script
  function sendToContent(type, data) {
    window.postMessage({
      source: '__api_health_checker__',
      type: type,
      data: data
    }, '*');
  }

  // =====================
  // 拦截 fetch
  // =====================
  const originalFetch = window.fetch;
  window.fetch = async function(input, init) {
    const id = generateId();
    const url = typeof input === 'string' ? input : (input && input.url ? input.url : String(input));
    const method = (init && init.method) || (input && input.method) || 'GET';

    // 忽略非 http(s) 请求
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return originalFetch.apply(this, arguments);
    }

    const startTime = Date.now();

    sendToContent('request', {
      id: id,
      url: url,
      method: method.toUpperCase(),
      timestamp: startTime
    });

    try {
      const response = await originalFetch.apply(this, arguments);
      const responseTime = Date.now() - startTime;

      // 异步读取响应体
      getResponseText(response).then(function(body) {
        sendToContent('response', {
          id: id,
          url: url,
          method: method.toUpperCase(),
          statusCode: response.status,
          statusText: response.statusText,
          responseTime: responseTime,
          contentType: response.headers.get('content-type') || '',
          responseBody: truncateBody(body),
          timestamp: Date.now()
        });
      });

      return response;
    } catch (error) {
      const responseTime = Date.now() - startTime;
      sendToContent('response', {
        id: id,
        url: url,
        method: method.toUpperCase(),
        statusCode: 0,
        statusText: 'Error',
        responseTime: responseTime,
        contentType: '',
        responseBody: error.message || 'Request failed',
        error: true,
        timestamp: Date.now()
      });
      throw error;
    }
  };

  // =====================
  // 拦截 XMLHttpRequest
  // =====================
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function(method, url) {
    this.__ahc_id = generateId();
    this.__ahc_method = method.toUpperCase();
    this.__ahc_url = url;
    this.__ahc_startTime = null;
    return originalOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function(body) {
    if (!this.__ahc_url || (!this.__ahc_url.startsWith('http://') && !this.__ahc_url.startsWith('https://'))) {
      return originalSend.apply(this, arguments);
    }

    const id = this.__ahc_id;
    const url = this.__ahc_url;
    const method = this.__ahc_method;
    this.__ahc_startTime = Date.now();

    sendToContent('request', {
      id: id,
      url: url,
      method: method,
      timestamp: Date.now()
    });

    this.addEventListener('load', function() {
      const responseTime = Date.now() - this.__ahc_startTime;
      let responseBody = '';
      try {
        responseBody = this.responseText;
      } catch (e) {
        responseBody = '[无法读取响应体]';
      }

      sendToContent('response', {
        id: id,
        url: url,
        method: method,
        statusCode: this.status,
        statusText: this.statusText,
        responseTime: responseTime,
        contentType: this.getResponseHeader('content-type') || '',
        responseBody: truncateBody(responseBody),
        timestamp: Date.now()
      });
    });

    this.addEventListener('error', function() {
      const responseTime = Date.now() - this.__ahc_startTime;
      sendToContent('response', {
        id: id,
        url: url,
        method: method,
        statusCode: 0,
        statusText: 'Network Error',
        responseTime: responseTime,
        contentType: '',
        responseBody: 'Network Error',
        error: true,
        timestamp: Date.now()
      });
    });

    this.addEventListener('timeout', function() {
      const responseTime = Date.now() - this.__ahc_startTime;
      sendToContent('response', {
        id: id,
        url: url,
        method: method,
        statusCode: 0,
        statusText: 'Timeout',
        responseTime: responseTime,
        contentType: '',
        responseBody: 'Request Timeout',
        error: true,
        timestamp: Date.now()
      });
    });

    return originalSend.apply(this, arguments);
  };
})();
