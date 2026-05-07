// ============================================
// popup.js - Popup 主逻辑
// ============================================

// 全局状态
let storeData = null;
let currentOrigin = '';
let currentApiId = null;
let isFormatted = false;

// ===== 初始化 =====
document.addEventListener('DOMContentLoaded', async function() {
  bindEvents();
  await loadData();
});

// ===== 事件绑定 =====
function bindEvents() {
  // 列表视图事件
  document.getElementById('rulesBtn').addEventListener('click', showRulesView);
  document.getElementById('retestAllBtn').addEventListener('click', retestAll);
  document.getElementById('clearBtn').addEventListener('click', clearData);
  document.getElementById('searchInput').addEventListener('input', renderList);
  document.getElementById('statusFilter').addEventListener('change', renderList);

  // 规则管理事件
  document.getElementById('rulesBackBtn').addEventListener('click', showListViewFromRules);
  document.getElementById('addRuleBtn').addEventListener('click', addWatchRule);
  document.getElementById('clearRulesBtn').addEventListener('click', clearWatchRules);
  document.getElementById('rulePathInput').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') addWatchRule();
  });
  document.getElementById('ruleNameInput').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') addWatchRule();
  });

  // 详情视图事件
  document.getElementById('backBtn').addEventListener('click', showListView);
  document.getElementById('retestSingleBtn').addEventListener('click', retestSingle);
  document.getElementById('copyBtn').addEventListener('click', copyResponse);
  document.getElementById('formatBtn').addEventListener('click', toggleFormat);

  // Tab 切换
  document.querySelectorAll('.tab-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.tab-btn').forEach(function(b) { b.classList.remove('active'); });
      btn.classList.add('active');
      var tab = btn.dataset.tab;
      document.getElementById('responseBody').style.display = tab === 'body' ? 'block' : 'none';
      document.getElementById('responseHeaders').style.display = tab === 'headers' ? 'block' : 'none';
    });
  });
}

// ===== 数据加载 =====
async function loadData() {
  chrome.runtime.sendMessage({ type: 'getData' }, function(data) {
    if (data) {
      storeData = data;
    }
    getCurrentTabAndRender();
  });
}

function getCurrentTabAndRender() {
  chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
    if (tabs.length > 0 && tabs[0].url) {
      try {
        currentOrigin = new URL(tabs[0].url).origin;
      } catch (e) {
        currentOrigin = tabs[0].url;
      }
    }
    renderList();
  });
}

// ===== 列表渲染 =====
function renderList() {
  if (!storeData) return;

  var origin = currentOrigin;
  document.getElementById('pageOrigin').textContent = origin || '未知页面';

  var apiIds = (storeData.pageApis && storeData.pageApis[origin]) || [];
  var apis = storeData.apis || {};

  // 获取当前域名的监听规则
  var rules = (storeData.watchRules && storeData.watchRules[origin]) || [];
  var hasRules = rules.length > 0;

  // 没有规则时，提示用户添加规则
  if (!hasRules) {
    document.getElementById('totalCount').textContent = '0';
    document.getElementById('successCount').textContent = '0';
    document.getElementById('errorCount').textContent = '0';
    
    var listEl = document.getElementById('apiList');
    listEl.innerHTML = '<div class="empty-state">' +
      '<div class="empty-icon">📋</div>' +
      '<p>请先添加监听规则</p>' +
      '<p class="empty-hint">点击「📋 规则」按钮添加需要监听的接口路径</p>' +
    '</div>';
    return;
  }

  // 搜索过滤
  var searchText = document.getElementById('searchInput').value.toLowerCase();
  var statusFilter = document.getElementById('statusFilter').value;

  // 第一步：过滤出有效的接口
  var validApis = [];
  apiIds.forEach(function(id) {
    var api = apis[id];
    if (!api) return;

    // 规则过滤：只显示匹配的
    var matched = false;
    try {
      var pathname = new URL(api.url).pathname;
      for (var i = 0; i < rules.length; i++) {
        if (pathname.indexOf(rules[i].path) !== -1) {
          matched = true;
          break;
        }
      }
    } catch (e) {
      matched = false;
    }
    if (!matched) return;

    // 搜索过滤
    if (searchText && api.url.toLowerCase().indexOf(searchText) === -1) return;

    // 状态过滤
    var status = getStatus(api);
    if (statusFilter === 'success' && status !== 'success') return;
    if (statusFilter === 'error' && status !== 'error') return;

    validApis.push(api);
  });

  // 第二步：去重（相同 URL+Method 只保留最新的一条）
  var dedupMap = {};
  validApis.forEach(function(api) {
    var key = api.method + '::' + api.url;
    var existing = dedupMap[key];
    if (!existing || api.timestamp > existing.timestamp) {
      dedupMap[key] = api;
    }
  });

  // 第三步：按最新时间倒序排列
  var dedupedApis = Object.values(dedupMap).sort(function(a, b) {
    return b.timestamp - a.timestamp;
  });

  // 统计（基于去重后的数据）
  var totalCount = dedupedApis.length;
  var successCount = 0;
  var errorCount = 0;
  dedupedApis.forEach(function(api) {
    var s = getStatus(api);
    if (s === 'success') successCount++;
    else errorCount++;
  });
  document.getElementById('totalCount').textContent = totalCount;
  document.getElementById('successCount').textContent = successCount;
  document.getElementById('errorCount').textContent = errorCount;

  // 渲染列表
  var listEl = document.getElementById('apiList');

  if (dedupedApis.length === 0) {
    listEl.innerHTML = '<div class="empty-state">' +
      '<div class="empty-icon">🔍</div>' +
      '<p>没有匹配监听规则的接口</p>' +
      '<p class="empty-hint">当前规则未匹配到任何接口，请检查规则路径</p>' +
    '</div>';
    return;
  }

  listEl.innerHTML = dedupedApis.map(function(api) {
    return createApiItemHtml(api);
  }).join('');

  // 绑定点击事件
  listEl.querySelectorAll('.api-item').forEach(function(item) {
    item.addEventListener('click', function() {
      var id = item.dataset.id;
      showDetailView(id);
    });
  });
}

function getStatus(api) {
  // 优先使用重新测试结果
  var result = api.lastRetestResult || api;
  if (result.error || result.statusCode === 0) return 'error';
  if (result.statusCode >= 200 && result.statusCode < 400) return 'success';
  return 'error';
}

function createApiItemHtml(api) {
  var status = getStatus(api);
  var result = api.lastRetestResult || api;
  var hasRetest = !!api.lastRetestResult;

  var statusCode = result.statusCode || '--';
  var responseTime = result.responseTime || '--';
  var timeClass = '';
  if (typeof responseTime === 'number') {
    timeClass = responseTime > 3000 ? 'slow' : (status === 'error' ? 'error' : '');
    responseTime = responseTime + 'ms';
  }

  var statusClass = status === 'success' ? 'success' : 'error';

  // 显示规则名称和完整URL
  var displayName = api.ruleName || '';
  
  // 统计成功和失败次数（兼容旧数据，从 history 计算）
  var history = api.history || [];
  var successCount = api.successCount;
  var errorCount = api.errorCount;
  
  // 如果没有预计算的统计值，从 history 计算
  if (typeof successCount === 'undefined' && history.length > 0) {
    successCount = history.filter(function(h) { return h.statusCode >= 200 && h.statusCode < 400; }).length;
    errorCount = history.filter(function(h) { return h.statusCode === 0 || h.statusCode >= 400; }).length;
  }
  
  successCount = successCount || 0;
  errorCount = errorCount || 0;
  var totalCount = successCount + errorCount;
  
  // 提取URL路径
  var urlPath = api.url;
  try {
    var u = new URL(api.url);
    urlPath = u.pathname + u.search;
  } catch (e) {}

  return '<div class="api-item" data-id="' + api.id + '">' +
    '<div class="api-status-dot ' + statusClass + '"></div>' +
    '<div class="api-info">' +
      '<div class="api-name-row">' +
        '<span class="method-tag ' + api.method + '">' + api.method + '</span>' +
        (displayName ? '<span class="api-rule-name">' + escapeHtml(displayName) + '</span>' : '') +
      '</div>' +
      '<div class="api-url-row">' +
        '<span class="api-url-text" title="' + escapeHtml(api.url) + '">' + escapeHtml(urlPath) + '</span>' +
      '</div>' +
      '<div class="api-meta-row">' +
        '<span class="status-code ' + statusClass + '">' + statusCode + '</span>' +
        '<span class="stats-badge success">✓ ' + successCount + '</span>' +
        '<span class="stats-badge error">✗ ' + errorCount + '</span>' +
        '<span class="total-count">共 ' + totalCount + ' 次</span>' +
        (hasRetest ? '<span class="retest-badge">重测</span>' : '') +
      '</div>' +
    '</div>' +
    '<div class="api-item-right">' +
      '<span class="api-response-time ' + timeClass + '">' + responseTime + '</span>' +
    '</div>' +
  '</div>';
}

// ===== 详情视图 =====
function showDetailView(apiId) {
  currentApiId = apiId;
  var api = storeData.apis[apiId];
  if (!api) return;

  document.getElementById('listView').style.display = 'none';
  document.getElementById('detailView').style.display = 'flex';

  // 基本信息
  document.getElementById('detailMethod').textContent = api.method;
  document.getElementById('detailMethod').className = 'method-badge ' + api.method;
  document.getElementById('detailUrl').textContent = api.url;
  document.getElementById('detailContentType').textContent = api.contentType || '--';

  // 原始状态
  var origStatus = api.statusCode || '--';
  var origStatusClass = (!api.error && api.statusCode >= 200 && api.statusCode < 400) ? 'success' : 'error';
  document.getElementById('detailStatus').textContent = origStatus + (api.statusText ? ' ' + api.statusText : '');
  document.getElementById('detailStatus').className = 'status-badge ' + origStatusClass;
  document.getElementById('detailTime').textContent = (api.responseTime || '--') + (api.responseTime ? 'ms' : '');

  // 调用统计
  document.getElementById('detailSuccessCount').textContent = api.successCount || 0;
  document.getElementById('detailErrorCount').textContent = api.errorCount || 0;
  document.getElementById('detailTotalCount').textContent = (api.successCount || 0) + (api.errorCount || 0);

  // 调用历史
  var history = api.history || [];
  document.getElementById('historyCount').textContent = '(' + history.length + '条)';
  var historyList = document.getElementById('historyList');
  
  if (history.length === 0) {
    historyList.innerHTML = '<div class="history-empty">暂无历史记录</div>';
  } else {
    // 倒序显示，最新的在前面
    historyList.innerHTML = history.slice().reverse().map(function(h, index) {
      var isSuccess = h.statusCode >= 200 && h.statusCode < 400;
      var statusClass = isSuccess ? 'success' : 'error';
      var time = new Date(h.timestamp).toLocaleString();
      // 点击查看详情，index 是反转后的顺序，对应原数组是 history.length - 1 - index
      var realIndex = history.length - 1 - index;
      return '<div class="history-item ' + statusClass + '" data-index="' + realIndex + '">' +
        '<span class="history-status">' + h.statusCode + '</span>' +
        '<span class="history-time">' + h.responseTime + 'ms</span>' +
        '<span class="history-date">' + time + '</span>' +
        '<span class="history-view">查看</span>' +
      '</div>';
    }).join('');

    // 绑定历史记录点击事件
    historyList.querySelectorAll('.history-item').forEach(function(item) {
      item.addEventListener('click', function() {
        var index = parseInt(item.dataset.index);
        var h = history[index];
        if (h) {
          // 显示选中的历史返回值
          document.getElementById('responseBody').textContent = h.responseBody || '暂无数据';
          document.getElementById('responseHeaders').textContent = 
            'Content-Type: ' + (h.contentType || '--') + 
            '\nStatus: ' + h.statusCode + ' ' + (h.statusText || '');
          isFormatted = false;
          document.getElementById('formatBtn').textContent = '{} 格式化';
          // 高亮选中项
          historyList.querySelectorAll('.history-item').forEach(function(i) { i.classList.remove('active'); });
          item.classList.add('active');
        }
      });
    });
  }

  // 重新测试结果
  if (api.lastRetestResult) {
    var r = api.lastRetestResult;
    document.getElementById('retestSection').style.display = 'block';
    var rStatusClass = (!r.error && r.statusCode >= 200 && r.statusCode < 400) ? 'success' : 'error';
    document.getElementById('retestStatus').textContent = r.statusCode + (r.statusText ? ' ' + r.statusText : '');
    document.getElementById('retestStatus').className = 'status-badge ' + rStatusClass;
    document.getElementById('retestTime').textContent = r.responseTime + 'ms';
    document.getElementById('retestTimestamp').textContent = new Date(r.timestamp).toLocaleString();
  } else {
    document.getElementById('retestSection').style.display = 'none';
  }

  // 返回值 - 优先显示重新测试结果
  var displayResult = api.lastRetestResult || api;
  isFormatted = false;
  document.getElementById('formatBtn').textContent = '{} 格式化';
  document.getElementById('responseBody').textContent = displayResult.responseBody || '暂无数据';
  document.getElementById('responseHeaders').textContent = 'Content-Type: ' + (displayResult.contentType || '--') +
    '\nStatus: ' + displayResult.statusCode + ' ' + displayResult.statusText;

  // 标题
  document.getElementById('detailTitle').textContent = api.method + ' 接口详情';
}

function showListView() {
  document.getElementById('detailView').style.display = 'none';
  document.getElementById('listView').style.display = 'flex';
  currentApiId = null;
}

function showListViewFromRules() {
  document.getElementById('rulesView').style.display = 'none';
  document.getElementById('listView').style.display = 'flex';
  loadData(); // 重新加载以刷新数据
}

// ===== 规则管理 =====
function showRulesView() {
  document.getElementById('listView').style.display = 'none';
  document.getElementById('rulesView').style.display = 'flex';
  
  // 先获取当前 tab 信息
  chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
    if (tabs.length > 0 && tabs[0].url) {
      try {
        currentOrigin = new URL(tabs[0].url).origin;
      } catch (e) {
        currentOrigin = tabs[0].url;
      }
    }
    
    // 再加载数据
    chrome.runtime.sendMessage({ type: 'getData' }, function(data) {
      if (data) {
        storeData = data;
      }
      renderRulesList();
    });
  });
}

function renderRulesList() {
  if (!storeData) return;

  var rules = (storeData.watchRules && storeData.watchRules[currentOrigin]) || [];
  var container = document.getElementById('rulesList');

  if (rules.length === 0) {
    container.innerHTML = '<div class="rules-empty"><div class="empty-icon">📋</div><p>暂无监听规则</p><p style="font-size:12px;color:#bbb;margin-top:8px;">当前监听该页面的所有接口</p></div>';
    return;
  }

  container.innerHTML = rules.map(function(rule) {
    // rule 现在是对象 { path, name, count }
    var displayName = rule.name || rule.path;
    var callCount = rule.count || 0;

    return '<div class="rule-item">' +
      '<div class="rule-info">' +
        '<span class="rule-name" title="' + escapeHtml(rule.path) + '">' + escapeHtml(displayName) + '</span>' +
        '<span class="rule-path-small">' + escapeHtml(rule.path) + '</span>' +
      '</div>' +
      '<span class="rule-call-count">📞 ' + callCount + ' 次</span>' +
      '<button class="btn btn-sm btn-danger rule-delete-btn" data-path="' + escapeHtml(rule.path) + '">删除</button>' +
    '</div>';
  }).join('');

  // 绑定删除事件
  container.querySelectorAll('.rule-delete-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      removeWatchRule(btn.dataset.path);
    });
  });
}

function addWatchRule() {
  var pathInput = document.getElementById('rulePathInput');
  var nameInput = document.getElementById('ruleNameInput');
  var path = pathInput.value.trim();
  var name = nameInput.value.trim();

  if (!path) {
    alert('请输入规则路径');
    return;
  }

  // 先获取当前 tab 信息（确保 currentOrigin 是最新的）
  chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
    if (tabs.length > 0 && tabs[0].url) {
      try {
        currentOrigin = new URL(tabs[0].url).origin;
      } catch (e) {
        currentOrigin = tabs[0].url;
      }
    }

    if (!currentOrigin) {
      alert('页面信息获取失败，请刷新插件');
      return;
    }

    // 自动补全前导斜杠
    if (!path.startsWith('/')) {
      path = '/' + path;
    }

    console.log('添加规则:', currentOrigin, path, name);

    chrome.runtime.sendMessage({
      type: 'addWatchRule',
      data: { origin: currentOrigin, path: path, name: name }
    }, function(response) {
      console.log('添加规则响应:', response);
      if (chrome.runtime.lastError) {
        console.error('Runtime error:', chrome.runtime.lastError);
        alert('添加规则失败: ' + chrome.runtime.lastError.message);
        return;
      }
      if (response && response.ok) {
        pathInput.value = '';
        nameInput.value = '';
        // 更新本地数据
        if (!storeData.watchRules) storeData.watchRules = {};
        storeData.watchRules[currentOrigin] = response.rules;
        renderRulesList();
      } else {
        alert('添加规则失败: ' + (response ? response.error : '未知错误'));
      }
    });
  });
}

function removeWatchRule(path) {
  chrome.runtime.sendMessage({
    type: 'removeWatchRule',
    data: { origin: currentOrigin, path: path }
  }, function(response) {
    if (response && response.ok) {
      if (!storeData.watchRules) storeData.watchRules = {};
      storeData.watchRules[currentOrigin] = response.rules;
      renderRulesList();
    }
  });
}

function clearWatchRules() {
  if (!confirm('确定清空当前页面的所有监听规则？清空后将监听所有接口。')) return;

  chrome.runtime.sendMessage({
    type: 'clearWatchRules',
    data: { origin: currentOrigin }
  }, function(response) {
    if (response && response.ok) {
      if (!storeData.watchRules) storeData.watchRules = {};
      storeData.watchRules[currentOrigin] = [];
      renderRulesList();
    }
  });
}

// ===== 重新测试 =====
function retestSingle() {
  if (!currentApiId) return;
  var api = storeData.apis[currentApiId];
  if (!api) return;

  var btn = document.getElementById('retestSingleBtn');
  btn.disabled = true;
  btn.textContent = '⏳ 测试中...';

  chrome.runtime.sendMessage({
    type: 'retest',
    data: {
      id: api.id,
      url: api.url,
      method: api.method
    }
  }, function(result) {
    btn.disabled = false;
    btn.textContent = '🔄 重测';
    if (result) {
      // 刷新详情视图
      showDetailView(currentApiId);
      // 刷新列表
      loadData();
    }
  });
}

function retestAll() {
  if (!currentOrigin) return;

  var btn = document.getElementById('retestAllBtn');
  btn.disabled = true;
  btn.textContent = '⏳ 测试中...';

  chrome.runtime.sendMessage({
    type: 'retestAll',
    data: { origin: currentOrigin }
  }, function(results) {
    btn.disabled = false;
    btn.textContent = '🔄 全部重测';
    loadData();
  });
}

// ===== 清除数据 =====
function clearData() {
  if (!currentOrigin) return;

  chrome.runtime.sendMessage({
    type: 'clearData',
    data: { origin: currentOrigin }
  }, function() {
    loadData();
  });
}

// ===== 复制返回值 =====
function copyResponse() {
  var body = document.getElementById('responseBody').textContent;
  navigator.clipboard.writeText(body).then(function() {
    var btn = document.getElementById('copyBtn');
    btn.textContent = '✅ 已复制';
    setTimeout(function() {
      btn.textContent = '📋 复制';
    }, 1500);
  });
}

// ===== 格式化JSON =====
function toggleFormat() {
  var el = document.getElementById('responseBody');
  var btn = document.getElementById('formatBtn');

  try {
    if (isFormatted) {
      el.textContent = el._rawText || el.textContent;
      btn.textContent = '{} 格式化';
      isFormatted = false;
    } else {
      el._rawText = el.textContent;
      var parsed = JSON.parse(el.textContent);
      el.textContent = JSON.stringify(parsed, null, 2);
      btn.textContent = '📄 原始';
      isFormatted = true;
    }
  } catch (e) {
    // 不是JSON，无法格式化
    btn.textContent = '❌ 非JSON';
    setTimeout(function() {
      btn.textContent = isFormatted ? '📄 原始' : '{} 格式化';
    }, 1500);
  }
}

// ===== 工具函数 =====
function escapeHtml(str) {
  var div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}