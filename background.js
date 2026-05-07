// ============================================
// background.js - Service Worker
// 数据存储、重新测试、Badge更新
// ============================================

var STORAGE_KEY = 'api_health_checker_data';

// 初始化默认数据结构
// watchRules: { [origin]: [{ path: '/api', name: '备注', count: 0 }, ...] }
function getDefaultData() {
  return {
    apis: {},
    pageApis: {},
    watchRules: {}
  };
}

// 加载数据 (返回 Promise)
function loadData() {
  return new Promise(function(resolve) {
    chrome.storage.local.get([STORAGE_KEY], function(result) {
      if (result[STORAGE_KEY]) {
        resolve(result[STORAGE_KEY]);
      } else {
        resolve(getDefaultData());
      }
    });
  });
}

// 保存数据 (返回 Promise)
function saveData(data) {
  return new Promise(function(resolve) {
    var obj = {};
    obj[STORAGE_KEY] = data;
    chrome.storage.local.set(obj, resolve);
  });
}

// 检查URL是否匹配监听规则，返回匹配的规则对象
function matchWatchRules(url, pageOrigin, store) {
  var rules = store.watchRules && store.watchRules[pageOrigin];
  if (!rules || rules.length === 0) return null;

  try {
    var pathname = new URL(url).pathname;
    for (var i = 0; i < rules.length; i++) {
      if (pathname.indexOf(rules[i].path) !== -1) return rules[i];
    }
  } catch (e) {
    return null;
  }
  return null;
}

// 更新 Badge
function updateBadge(tabId) {
  loadData().then(function(data) {
    chrome.tabs.get(tabId, function(tab) {
      if (chrome.runtime.lastError || !tab || !tab.url) return;

      var origin;
      try {
        origin = new URL(tab.url).origin;
      } catch (e) {
        return;
      }

      var apiIds = data.pageApis[origin] || [];
      var rules = data.watchRules && data.watchRules[origin];
      var hasRules = rules && rules.length > 0;

      var filteredApis = [];
      apiIds.forEach(function(id) {
        var api = data.apis[id];
        if (!api) return;
        if (hasRules) {
          var matched = matchWatchRules(api.url, origin, data);
          if (!matched) return;
        }
        filteredApis.push(api);
      });

      if (filteredApis.length === 0) {
        chrome.action.setBadgeText({ text: '', tabId: tabId });
        return;
      }

      var errorCount = 0;
      filteredApis.forEach(function(api) {
        var status = api.lastRetestResult ? api.lastRetestResult.statusCode : api.statusCode;
        if (status === 0 || status >= 400) errorCount++;
      });

      if (errorCount > 0) {
        chrome.action.setBadgeText({ text: String(errorCount), tabId: tabId });
        chrome.action.setBadgeBackgroundColor({ color: '#ff4444', tabId: tabId });
      } else {
        chrome.action.setBadgeText({ text: String(filteredApis.length), tabId: tabId });
        chrome.action.setBadgeBackgroundColor({ color: '#4CAF50', tabId: tabId });
      }
    });
  });
}

// 处理请求消息
function handleRequest(data, pageUrl, pageOrigin) {
  loadData().then(function(store) {
    var matchedRule = matchWatchRules(data.url, pageOrigin, store);
    if (!matchedRule) return;

    // 增加匹配规则的调用次数
    matchedRule.count = (matchedRule.count || 0) + 1;

    var existingId = Object.keys(store.apis).find(function(id) {
      var api = store.apis[id];
      return api.url === data.url && api.method === data.method;
    });

    if (existingId) {
      store.apis[existingId].lastSeen = data.timestamp;
      store.apis[existingId].lastSeenPage = pageUrl;
      store.apis[existingId].callCount = (store.apis[existingId].callCount || 0) + 1;
    }

    saveData(store);
  });
}

// 处理响应消息
function handleResponse(data, pageUrl, pageOrigin) {
  loadData().then(function(store) {
    var matchedRule = matchWatchRules(data.url, pageOrigin, store);
    if (!matchedRule) return;

    // 生成唯一key用于合并相同接口
    var apiKey = data.method + '::' + data.url;
    
    // 查找是否已存在相同接口
    var existingId = Object.keys(store.apis).find(function(id) {
      var api = store.apis[id];
      return api.url === data.url && api.method === data.method;
    });

    if (existingId) {
      // 更新最新状态
      var api = store.apis[existingId];
      api.statusCode = data.statusCode;
      api.statusText = data.statusText;
      api.responseTime = data.responseTime;
      api.responseBody = data.responseBody;
      api.contentType = data.contentType;
      api.error = data.error || false;
      api.lastSeen = data.timestamp;
      api.lastSeenPage = pageUrl;
      api.timestamp = data.timestamp;
      api.ruleName = matchedRule.name;
      delete api.lastRetestResult;
      
      // 添加到历史记录（保存响应体）
      if (!api.history) api.history = [];
      api.history.push({
        statusCode: data.statusCode,
        statusText: data.statusText,
        responseTime: data.responseTime,
        responseBody: data.responseBody,
        contentType: data.contentType,
        timestamp: data.timestamp,
        error: data.error || false
      });
      // 只保留最近20条记录（因为保存了响应体会占用较多存储）
      if (api.history.length > 20) {
        api.history = api.history.slice(-20);
      }
      
      // 更新统计
      api.successCount = api.history.filter(function(h) { return h.statusCode >= 200 && h.statusCode < 400; }).length;
      api.errorCount = api.history.filter(function(h) { return h.statusCode === 0 || h.statusCode >= 400; }).length;
    } else {
      // 创建新接口记录
      var newApi = {
        id: data.id,
        url: data.url,
        method: data.method,
        statusCode: data.statusCode,
        statusText: data.statusText,
        responseTime: data.responseTime,
        responseBody: data.responseBody,
        contentType: data.contentType,
        error: data.error || false,
        firstSeen: data.timestamp,
        lastSeen: data.timestamp,
        firstSeenPage: pageUrl,
        lastSeenPage: pageUrl,
        timestamp: data.timestamp,
        ruleName: matchedRule.name,
        history: [{
          statusCode: data.statusCode,
          statusText: data.statusText,
          responseTime: data.responseTime,
          responseBody: data.responseBody,
          contentType: data.contentType,
          timestamp: data.timestamp,
          error: data.error || false
        }],
        successCount: (data.statusCode >= 200 && data.statusCode < 400) ? 1 : 0,
        errorCount: (data.statusCode === 0 || data.statusCode >= 400) ? 1 : 0
      };
      
      store.apis[data.id] = newApi;

      if (!store.pageApis[pageOrigin]) {
        store.pageApis[pageOrigin] = [];
      }
      store.pageApis[pageOrigin].push(data.id);
    }

    saveData(store);

    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      if (tabs.length > 0) updateBadge(tabs[0].id);
    });
  });
}

// 重新测试接口
function retestApi(apiData) {
  return new Promise(function(resolve) {
    var startTime = Date.now();
    fetch(apiData.url, {
      method: apiData.method,
      headers: { 'Accept': 'application/json, text/plain, */*' }
    }).then(function(response) {
      var responseTime = Date.now() - startTime;
      response.text().then(function(body) {
        if (body.length > 50000) {
          body = body.substring(0, 50000) + '\n... [已截断]';
        }
        resolve({
          success: true,
          statusCode: response.status,
          statusText: response.statusText,
          responseTime: responseTime,
          responseBody: body,
          contentType: response.headers.get('content-type') || '',
          error: false,
          timestamp: Date.now()
        });
      }).catch(function() {
        resolve({
          success: true,
          statusCode: response.status,
          statusText: response.statusText,
          responseTime: Date.now() - startTime,
          responseBody: '[无法读取响应体]',
          contentType: response.headers.get('content-type') || '',
          error: false,
          timestamp: Date.now()
        });
      });
    }).catch(function(error) {
      resolve({
        success: false,
        statusCode: 0,
        statusText: 'Error',
        responseTime: Date.now() - startTime,
        responseBody: error.message || 'Request failed',
        contentType: '',
        error: true,
        timestamp: Date.now()
      });
    });
  });
}

// 消息监听 - 使用同步返回 true 保持通道
chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
  // 处理请求和响应（不需要响应）
  if (message.type === 'request') {
    handleRequest(message.data, message.pageUrl, message.pageOrigin);
    return false;
  }
  
  if (message.type === 'response') {
    handleResponse(message.data, message.pageUrl, message.pageOrigin);
    return false;
  }

  // 以下是需要响应的异步操作
  if (message.type === 'getData') {
    loadData().then(function(data) {
      sendResponse(data);
    });
    return true;
  }

  if (message.type === 'retest') {
    retestApi(message.data).then(function(result) {
      loadData().then(function(store) {
        if (store.apis[message.data.id]) {
          store.apis[message.data.id].lastRetestResult = result;
          saveData(store).then(function() {
            sendResponse(result);
          });
        } else {
          sendResponse(result);
        }
      });
    });
    return true;
  }

  if (message.type === 'retestAll') {
    loadData().then(function(store) {
      var origin = message.data.origin;
      var apiIds = store.pageApis[origin] || [];
      var results = {};
      var promises = [];

      apiIds.forEach(function(id) {
        var api = store.apis[id];
        if (api) {
          promises.push(retestApi(api).then(function(result) {
            store.apis[id].lastRetestResult = result;
            results[id] = result;
          }));
        }
      });

      Promise.all(promises).then(function() {
        saveData(store).then(function() {
          sendResponse(results);
        });
      });
    });
    return true;
  }

  if (message.type === 'clearData') {
    loadData().then(function(store) {
      var origin = message.data.origin;
      if (origin) {
        var apiIds = store.pageApis[origin] || [];
        apiIds.forEach(function(id) {
          delete store.apis[id];
        });
        delete store.pageApis[origin];
        saveData(store).then(function() {
          sendResponse({ ok: true });
        });
      } else {
        chrome.storage.local.remove([STORAGE_KEY], function() {
          sendResponse({ ok: true });
        });
      }
    });
    return true;
  }

  if (message.type === 'deleteApi') {
    loadData().then(function(store) {
      var id = message.data.id;
      var origin = message.data.origin;
      delete store.apis[id];
      if (store.pageApis[origin]) {
        store.pageApis[origin] = store.pageApis[origin].filter(function(apiId) {
          return apiId !== id;
        });
      }
      saveData(store).then(function() {
        sendResponse({ ok: true });
      });
    });
    return true;
  }

  if (message.type === 'addWatchRule') {
    var origin = message.data.origin;
    var path = message.data.path;
    var name = message.data.name;

    if (!origin) {
      sendResponse({ ok: false, error: 'origin 为空' });
      return true;
    }
    if (!path) {
      sendResponse({ ok: false, error: '路径不能为空' });
      return true;
    }

    loadData().then(function(store) {
      if (!store.watchRules) store.watchRules = {};
      if (!store.watchRules[origin]) store.watchRules[origin] = [];

      // 检查是否已存在相同路径
      var existing = store.watchRules[origin].find(function(r) {
        return r.path === path;
      });
      
      if (existing) {
        existing.name = name || existing.name;
      } else {
        store.watchRules[origin].push({
          path: path,
          name: name || path,
          count: 0
        });
      }

      saveData(store).then(function() {
        sendResponse({ ok: true, rules: store.watchRules[origin] });
      });
    });
    return true;
  }

  if (message.type === 'removeWatchRule') {
    loadData().then(function(store) {
      var origin = message.data.origin;
      var path = message.data.path;

      if (store.watchRules && store.watchRules[origin]) {
        store.watchRules[origin] = store.watchRules[origin].filter(function(r) {
          return r.path !== path;
        });
      }

      saveData(store).then(function() {
        sendResponse({ ok: true, rules: store.watchRules[origin] || [] });
      });
    });
    return true;
  }

  if (message.type === 'clearWatchRules') {
    loadData().then(function(store) {
      var origin = message.data.origin;
      if (store.watchRules) {
        delete store.watchRules[origin];
      }
      saveData(store).then(function() {
        chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
          if (tabs.length > 0) updateBadge(tabs[0].id);
          sendResponse({ ok: true, rules: [] });
        });
      });
    });
    return true;
  }

  return false;
});

// 标签页切换时更新 Badge
chrome.tabs.onActivated.addListener(function(activeInfo) {
  updateBadge(activeInfo.tabId);
});

// 标签页更新时更新 Badge
chrome.tabs.onUpdated.addListener(function(tabId, changeInfo, tab) {
  if (changeInfo.status === 'complete') {
    updateBadge(tabId);
  }
});
