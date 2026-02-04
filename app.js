// ========== State ==========
let projects = [];
// currentProjectId는 사이드바 하이라이트 용도로만 유지
let currentProjectId = null;

// Multi-panel state — 각 패널이 독립적으로 프로젝트+세션 관리
const LAYOUT_PANEL_COUNT = { '1col': 1, '2col': 2, '3col': 3, '2x2': 4, '4col': 4 };
let currentLayout = localStorage.getItem('claude-chat-layout') || '1col';
let panels = []; // [{ projectId, sessionId, sessions[], isStreaming, abortController }]

// ========== DOM ==========
const $ = (sel) => document.querySelector(sel);
const projectList = $('#projectList');
const emptyState = $('#emptyState');
const chatArea = $('#chatArea');
const panelContainer = $('#panelContainer');

// ========== Init ==========
document.addEventListener('DOMContentLoaded', () => {
  loadTheme();
  loadProjects();
  setupEvents();
  setLayout(currentLayout, true);
});

function setupEvents() {
  $('#addProjectBtn').onclick = openProjectModal;
  $('#closeModalBtn').onclick = closeProjectModal;
  $('#cancelModalBtn').onclick = closeProjectModal;
  $('#confirmProjectBtn').onclick = addProject;
  $('#toggleThemeBtn').onclick = toggleTheme;
  $('#settingsBtn').onclick = openSettings;
  $('#closeSettingsBtn').onclick = closeSettings;
  $('#toggleSidebarBtn').onclick = toggleSidebar;
  $('#expandSidebarBtn').onclick = toggleSidebar;

  // Layout buttons
  document.querySelectorAll('.layout-btn').forEach(btn => {
    btn.onclick = () => setLayout(btn.dataset.layout);
  });

  // Click outside modal
  $('#projectModal').addEventListener('click', (e) => {
    if (e.target === $('#projectModal')) closeProjectModal();
  });
  $('#settingsModal').addEventListener('click', (e) => {
    if (e.target === $('#settingsModal')) closeSettings();
  });
}

// ========== Sidebar Toggle ==========
function toggleSidebar() {
  const sidebar = $('#sidebar');
  const expandBtn = $('#expandSidebarBtn');
  const collapsed = sidebar.classList.toggle('collapsed');
  expandBtn.classList.toggle('hidden', !collapsed);
  localStorage.setItem('claude-chat-sidebar-collapsed', collapsed ? '1' : '');
}

// Init sidebar state
if (localStorage.getItem('claude-chat-sidebar-collapsed') === '1') {
  $('#sidebar').classList.add('collapsed');
  $('#expandSidebarBtn').classList.remove('hidden');
}

// ========== Theme ==========
function loadTheme() {
  const theme = localStorage.getItem('claude-chat-theme') || 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  $('#toggleThemeBtn').textContent = theme === 'dark' ? '☀️' : '🌙';
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('claude-chat-theme', next);
  $('#toggleThemeBtn').textContent = next === 'dark' ? '☀️' : '🌙';
}

// ========== Layout ==========
function setLayout(layout, init = false) {
  const count = LAYOUT_PANEL_COUNT[layout];
  if (!count) return;

  currentLayout = layout;
  localStorage.setItem('claude-chat-layout', layout);

  // Update active button
  document.querySelectorAll('.layout-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.layout === layout);
  });

  // Update container class
  panelContainer.className = `panel-container layout-${layout}`;

  // Adjust panels array — 기존 패널 상태 유지
  while (panels.length < count) {
    panels.push({ projectId: null, sessionId: null, sessions: [], isStreaming: false, abortController: null });
  }

  // Rebuild DOM
  rebuildPanels();
}

function rebuildPanels() {
  const count = LAYOUT_PANEL_COUNT[currentLayout];
  panelContainer.innerHTML = '';

  for (let i = 0; i < count; i++) {
    const panel = createPanelElement(i);
    panelContainer.appendChild(panel);
    updatePanelProjectSelect(i);
    updatePanelSessionSelect(i);
    renderPanelMessages(i);
  }
}

function createPanelElement(index) {
  const div = document.createElement('div');
  div.className = 'chat-panel';
  div.dataset.panelIndex = index;
  div.innerHTML = `
    <div class="panel-header">
      <select class="panel-project-select" data-panel="${index}"></select>
      <select class="panel-session-select" data-panel="${index}"></select>
      <button class="panel-new-session btn btn-sm btn-ghost" data-panel="${index}" title="새 세션">+</button>
      <button class="panel-import-btn btn btn-sm btn-ghost" data-panel="${index}" title="기존 세션 가져오기">📥</button>
    </div>
    <div class="panel-messages" data-panel="${index}"></div>
    <div class="panel-input">
      <div class="panel-input-wrapper">
        <textarea class="panel-textarea" data-panel="${index}" placeholder="메시지 입력... (⌘+Enter)" rows="2"></textarea>
        <button class="btn btn-primary panel-send-btn" data-panel="${index}" title="전송">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>
          </svg>
        </button>
      </div>
      <div class="panel-input-hint">⌘+Enter</div>
    </div>
  `;

  // Project select change
  const projectSelect = div.querySelector('.panel-project-select');
  projectSelect.onchange = () => {
    const projectId = projectSelect.value || null;
    selectPanelProject(index, projectId);
  };

  // Session select change
  const sessionSelect = div.querySelector('.panel-session-select');
  sessionSelect.onchange = () => {
    panels[index].sessionId = sessionSelect.value || null;
    renderPanelMessages(index);
  };

  div.querySelector('.panel-new-session').onclick = () => createPanelSession(index);
  div.querySelector('.panel-import-btn').onclick = () => openImportModal(index);
  div.querySelector('.panel-send-btn').onclick = () => sendPanelMessage(index);

  const textarea = div.querySelector('.panel-textarea');
  textarea.addEventListener('keydown', (e) => {
    if (e.metaKey && e.key === 'Enter') {
      e.preventDefault();
      sendPanelMessage(index);
    }
  });
  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 150) + 'px';
  });

  return div;
}

// ========== Panel Project/Session Management ==========

function updatePanelProjectSelect(index) {
  const select = panelContainer.querySelector(`.panel-project-select[data-panel="${index}"]`);
  if (!select) return;

  const currentVal = panels[index].projectId;
  select.innerHTML = '<option value="">— 프로젝트 선택 —</option>' +
    projects.map(p => `<option value="${p.id}" ${p.id === currentVal ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('');
}

function updatePanelSessionSelect(index) {
  const select = panelContainer.querySelector(`.panel-session-select[data-panel="${index}"]`);
  if (!select) return;

  const panel = panels[index];
  const currentVal = panel.sessionId;
  const sessions = panel.sessions || [];

  if (!panel.projectId) {
    select.innerHTML = '<option value="">— 세션 —</option>';
    select.disabled = true;
    return;
  }

  select.disabled = false;
  select.innerHTML = '<option value="">— 세션 선택 —</option>' +
    sessions.map(s => `<option value="${s.id}" ${s.id === currentVal ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('');
}

function updateAllPanelProjectSelects() {
  const count = LAYOUT_PANEL_COUNT[currentLayout];
  for (let i = 0; i < count; i++) {
    updatePanelProjectSelect(i);
  }
}

function updateAllPanelSelects() {
  const count = LAYOUT_PANEL_COUNT[currentLayout];
  for (let i = 0; i < count; i++) {
    updatePanelProjectSelect(i);
    updatePanelSessionSelect(i);
  }
}

async function selectPanelProject(index, projectId) {
  const panel = panels[index];
  panel.projectId = projectId;
  panel.sessionId = null;
  panel.sessions = [];

  // 사이드바 하이라이트 업데이트
  updateSidebarHighlight();

  if (!projectId) {
    updatePanelSessionSelect(index);
    renderPanelMessages(index);
    return;
  }

  // 해당 프로젝트의 세션 로드
  try {
    const res = await fetch(`/api/sessions/${projectId}`);
    panel.sessions = await res.json();
  } catch (e) {
    panel.sessions = [];
  }

  // 세션이 없으면 자동 생성
  if (panel.sessions.length === 0) {
    const session = await createNewSessionForProject(projectId);
    if (session) {
      panel.sessions.push(session);
    }
  }

  // 가장 최근 세션 자동 선택
  if (panel.sessions.length > 0) {
    panel.sessionId = panel.sessions[panel.sessions.length - 1].id;
  }

  updatePanelSessionSelect(index);
  renderPanelMessages(index);
}

// ========== Projects ==========
async function loadProjects() {
  try {
    const res = await fetch('/api/projects');
    projects = await res.json();
    renderProjects();
    updateEmptyState();
    // 프로젝트 목록 변경 시 모든 패널의 프로젝트 select 업데이트
    updateAllPanelProjectSelects();
  } catch (e) {
    console.error('프로젝트 로드 실패:', e);
  }
}

function updateEmptyState() {
  if (projects.length === 0) {
    emptyState.classList.remove('hidden');
    chatArea.classList.add('hidden');
  } else {
    emptyState.classList.add('hidden');
    chatArea.classList.remove('hidden');
  }
}

function updateSidebarHighlight() {
  // 첫 번째 패널의 프로젝트를 하이라이트
  const count = LAYOUT_PANEL_COUNT[currentLayout];
  currentProjectId = null;
  for (let i = 0; i < count; i++) {
    if (panels[i] && panels[i].projectId) {
      currentProjectId = panels[i].projectId;
      break;
    }
  }
  renderProjects();
}

function renderProjects() {
  projectList.innerHTML = projects.map(p => `
    <div class="project-item ${p.id === currentProjectId ? 'active' : ''}" data-id="${p.id}">
      <div class="project-info" onclick="selectProject('${p.id}')">
        <div class="project-name">📁 ${escapeHtml(p.name)}</div>
        <div class="project-path">${escapeHtml(p.path)}</div>
      </div>
      <button class="delete-btn" onclick="deleteProject('${p.id}', event)" title="삭제">&times;</button>
    </div>
  `).join('');
}

async function selectProject(id) {
  const count = LAYOUT_PANEL_COUNT[currentLayout];

  if (count === 1) {
    // 1col 레이아웃이면 패널 0에 할당
    await selectPanelProject(0, id);
  } else {
    // 멀티 레이아웃이면 비어있는(프로젝트 미선택) 첫 번째 패널에 할당
    let targetIndex = -1;
    for (let i = 0; i < count; i++) {
      if (!panels[i].projectId) {
        targetIndex = i;
        break;
      }
    }
    // 비어있는 패널이 없으면 패널 0에 할당
    if (targetIndex === -1) targetIndex = 0;
    await selectPanelProject(targetIndex, id);
  }

  // 프로젝트 select UI 업데이트
  updateAllPanelProjectSelects();
}

async function createNewSessionForProject(projectId) {
  if (!projectId) return null;
  try {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId })
    });
    const session = await res.json();
    return session;
  } catch (e) {
    console.error('세션 생성 실패:', e);
    return null;
  }
}

async function createPanelSession(index) {
  const panel = panels[index];
  if (!panel.projectId) return;

  const session = await createNewSessionForProject(panel.projectId);
  if (session) {
    panel.sessions.push(session);
    panel.sessionId = session.id;
    updatePanelSessionSelect(index);
    renderPanelMessages(index);
  }
}

async function deleteProject(id, event) {
  event.stopPropagation();
  if (!confirm('프로젝트를 삭제하시겠습니까?')) return;

  try {
    await fetch(`/api/projects/${id}`, { method: 'DELETE' });

    // 해당 프로젝트를 사용하는 패널 초기화
    panels.forEach(p => {
      if (p.projectId === id) {
        p.projectId = null;
        p.sessionId = null;
        p.sessions = [];
        p.isStreaming = false;
      }
    });

    await loadProjects();
    rebuildPanels();
  } catch (e) {
    console.error('삭제 실패:', e);
  }
}

// ========== Project Modal ==========
let browserPath = '';

function openProjectModal() {
  $('#projectModal').classList.remove('hidden');
  $('#projectName').value = '';
  $('#projectPath').value = '';
  browseTo('~');
}

function closeProjectModal() {
  $('#projectModal').classList.add('hidden');
}

async function browseTo(targetPath) {
  try {
    const res = await fetch(`/api/browse?path=${encodeURIComponent(targetPath)}`);
    const data = await res.json();
    if (data.error) {
      console.error(data.error);
      return;
    }

    browserPath = data.current;
    $('#projectPath').value = browserPath;
    $('#browserCurrent').innerHTML = `
      <button class="parent-btn" onclick="browseTo('${escapeAttr(browserPath + '/..')}')">⬆ 상위</button>
      <span>${escapeHtml(browserPath)}</span>
    `;

    const browserList = $('#browserList');
    if (data.folders.length === 0) {
      browserList.innerHTML = '<div class="browser-item" style="color:var(--text-muted)">하위 폴더 없음</div>';
    } else {
      browserList.innerHTML = data.folders.map(f => `
        <div class="browser-item" onclick="browseTo('${escapeAttr(browserPath + '/' + f)}')">
          <span class="folder-icon">📂</span> ${escapeHtml(f)}
        </div>
      `).join('');
    }
  } catch (e) {
    console.error('폴더 탐색 실패:', e);
  }
}

async function addProject() {
  const name = $('#projectName').value.trim();
  const projectPath = $('#projectPath').value.trim();

  if (!name || !projectPath) {
    alert('이름과 경로를 입력하세요.');
    return;
  }

  try {
    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, path: projectPath })
    });
    const data = await res.json();
    if (data.success) {
      closeProjectModal();
      await loadProjects();
      selectProject(data.id);
    } else {
      alert(data.error || '추가 실패');
    }
  } catch (e) {
    alert('프로젝트 추가 실패');
  }
}

// ========== Messages ==========
function renderPanelMessages(index) {
  const msgDiv = panelContainer.querySelector(`.panel-messages[data-panel="${index}"]`);
  if (!msgDiv) return;

  const panel = panels[index];

  // 프로젝트 미선택
  if (!panel.projectId) {
    msgDiv.innerHTML = `
      <div class="panel-empty">
        <div style="font-size: 36px;">📁</div>
        <p>프로젝트를 선택하세요</p>
      </div>
    `;
    return;
  }

  const sessionId = panel.sessionId;
  const session = panel.sessions.find(s => s.id === sessionId);

  if (!session || !session.messages || session.messages.length === 0) {
    msgDiv.innerHTML = `
      <div class="panel-empty">
        <div style="font-size: 36px;">🤖</div>
        <p>Claude와 대화를 시작하세요!</p>
      </div>
    `;
    return;
  }

  msgDiv.innerHTML = session.messages.map(m => renderMessage(m)).join('');
  scrollPanelToBottom(index);
}

function renderMessage(msg) {
  const time = new Date(msg.timestamp).toLocaleTimeString('ko-KR', {
    hour: '2-digit', minute: '2-digit'
  });

  const content = msg.role === 'assistant'
    ? formatAssistantMessage(msg.content)
    : escapeHtml(msg.content);

  return `
    <div class="message ${msg.role}">
      <div class="message-bubble">${content}</div>
      <div class="message-time">${time}</div>
    </div>
  `;
}

function formatAssistantMessage(text) {
  let result = escapeHtml(text);
  result = result.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    return `<pre><code class="language-${lang}">${code}</code></pre>`;
  });
  result = result.replace(/`([^`]+)`/g, '<code>$1</code>');
  result = result.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return result;
}

function scrollPanelToBottom(index) {
  const msgDiv = panelContainer.querySelector(`.panel-messages[data-panel="${index}"]`);
  if (msgDiv) {
    requestAnimationFrame(() => {
      msgDiv.scrollTop = msgDiv.scrollHeight;
    });
  }
}

// ========== Chat ==========
async function sendPanelMessage(index) {
  const panel = panels[index];
  if (!panel || panel.isStreaming || !panel.projectId) return;

  const textarea = panelContainer.querySelector(`.panel-textarea[data-panel="${index}"]`);
  const sendBtn = panelContainer.querySelector(`.panel-send-btn[data-panel="${index}"]`);
  const message = textarea.value.trim();
  if (!message) return;

  // Auto-create session if none selected
  if (!panel.sessionId) {
    const session = await createNewSessionForProject(panel.projectId);
    if (!session) return;
    panel.sessions.push(session);
    panel.sessionId = session.id;
    updatePanelSessionSelect(index);
  }

  panel.isStreaming = true;
  sendBtn.disabled = true;
  textarea.value = '';
  textarea.style.height = 'auto';

  // Add user message locally
  const session = panel.sessions.find(s => s.id === panel.sessionId);
  if (session) {
    if (!session.messages) session.messages = [];
    session.messages.push({
      role: 'user',
      content: message,
      timestamp: new Date().toISOString()
    });
  }
  renderPanelMessages(index);

  // Add streaming indicator
  const msgDiv = panelContainer.querySelector(`.panel-messages[data-panel="${index}"]`);
  const streamingMsg = document.createElement('div');
  streamingMsg.className = 'message assistant';
  streamingMsg.innerHTML = `
    <div class="message-bubble">
      <div class="streaming-indicator">
        <div class="dot"></div><div class="dot"></div><div class="dot"></div>
      </div>
    </div>
  `;
  msgDiv.appendChild(streamingMsg);
  scrollPanelToBottom(index);

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: panel.projectId,
        sessionId: panel.sessionId,
        message
      })
    });

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let buffer = '';
    let currentEvent = 'message';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('event: ')) {
          currentEvent = line.slice(7).trim();
        } else if (line.startsWith('data: ')) {
          const jsonStr = line.slice(6);
          if (currentEvent === 'done' || currentEvent === 'error') {
            currentEvent = 'message';
            continue;
          }
          try {
            const text = JSON.parse(jsonStr);
            if (typeof text === 'string') {
              fullText += text;
              const formatted = formatAssistantMessage(fullText);
              streamingMsg.querySelector('.message-bubble').innerHTML = formatted;
              scrollPanelToBottom(index);
            }
          } catch (e) {}
          currentEvent = 'message';
        }
      }
    }

    // Save response locally
    if (session && fullText) {
      session.messages.push({
        role: 'assistant',
        content: fullText,
        timestamp: new Date().toISOString()
      });
    }

    renderPanelMessages(index);

  } catch (e) {
    console.error('채팅 실패:', e);
    streamingMsg.querySelector('.message-bubble').innerHTML =
      `<span style="color:var(--danger)">⚠️ 오류: ${escapeHtml(e.message)}</span>`;
  } finally {
    panel.isStreaming = false;
    sendBtn.disabled = false;
    textarea.focus();
  }
}

// ========== Utils ==========
function escapeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeAttr(str) {
  return str.replace(/'/g, "\\'").replace(/"/g, '&quot;');
}

// ========== Settings ==========
function openSettings() {
  $('#settingsModal').classList.remove('hidden');
  switchSettingsTab('projects');
  loadSettingsProjectList();
}

function closeSettings() {
  $('#settingsModal').classList.add('hidden');
}

function switchSettingsTab(tabName) {
  document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'));
  document.querySelector(`.settings-tab[data-tab="${tabName}"]`).classList.add('active');
  document.querySelectorAll('.settings-tab-content').forEach(c => c.classList.remove('active'));

  if (tabName === 'projects') {
    $('#settingsTabProjects').classList.add('active');
  } else if (tabName === 'environment') {
    $('#settingsTabEnvironment').classList.add('active');
    loadSettingsEnv();
  }
}

function loadSettingsProjectList() {
  const container = $('#settingsProjectList');
  if (projects.length === 0) {
    container.innerHTML = '<div style="color:var(--text-muted);font-size:13px;">등록된 프로젝트가 없습니다.</div>';
    return;
  }
  container.innerHTML = projects.map(p => `
    <div class="settings-project-item">
      <div class="settings-project-info">
        <span class="settings-project-name">📁 ${escapeHtml(p.name)}</span>
        <span class="settings-project-path">${escapeHtml(p.path)}</span>
      </div>
      <button class="btn btn-sm btn-ghost settings-project-delete" onclick="deleteProjectFromSettings('${p.id}')" title="삭제">🗑️</button>
    </div>
  `).join('');
}

async function deleteProjectFromSettings(id) {
  if (!confirm('프로젝트를 삭제하시겠습니까?')) return;
  try {
    await fetch(`/api/projects/${id}`, { method: 'DELETE' });

    // 해당 프로젝트를 사용하는 패널 초기화
    panels.forEach(p => {
      if (p.projectId === id) {
        p.projectId = null;
        p.sessionId = null;
        p.sessions = [];
        p.isStreaming = false;
      }
    });

    await loadProjects();
    loadSettingsProjectList();
    rebuildPanels();
  } catch (e) {
    console.error('삭제 실패:', e);
  }
}

let settingsBrowserPath = '';

function openSettingsFolderBrowser() {
  $('#settingsFolderBrowser').classList.remove('hidden');
  browseSettingsTo('~');
}

async function browseSettingsTo(targetPath) {
  try {
    const res = await fetch(`/api/browse?path=${encodeURIComponent(targetPath)}`);
    const data = await res.json();
    if (data.error) return;

    settingsBrowserPath = data.current;
    $('#settingsProjectPath').value = settingsBrowserPath;
    $('#settingsBrowserCurrent').innerHTML = `
      <button class="parent-btn" onclick="browseSettingsTo('${escapeAttr(settingsBrowserPath + '/..')}')">⬆ 상위</button>
      <span>${escapeHtml(settingsBrowserPath)}</span>
    `;

    const list = $('#settingsBrowserList');
    if (data.folders.length === 0) {
      list.innerHTML = '<div class="browser-item" style="color:var(--text-muted)">하위 폴더 없음</div>';
    } else {
      list.innerHTML = data.folders.map(f => `
        <div class="browser-item" onclick="browseSettingsTo('${escapeAttr(settingsBrowserPath + '/' + f)}')">
          <span class="folder-icon">📂</span> ${escapeHtml(f)}
        </div>
      `).join('');
    }
  } catch (e) {
    console.error('폴더 탐색 실패:', e);
  }
}

async function addProjectFromSettings() {
  const name = $('#settingsProjectName').value.trim();
  const projectPath = $('#settingsProjectPath').value.trim();
  if (!name || !projectPath) {
    alert('이름과 경로를 입력하세요.');
    return;
  }

  try {
    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, path: projectPath })
    });
    const data = await res.json();
    if (data.success) {
      $('#settingsProjectName').value = '';
      $('#settingsProjectPath').value = '';
      $('#settingsFolderBrowser').classList.add('hidden');
      await loadProjects();
      loadSettingsProjectList();
    } else {
      alert(data.error || '추가 실패');
    }
  } catch (e) {
    alert('프로젝트 추가 실패');
  }
}

async function loadSettingsEnv() {
  try {
    const res = await fetch('/api/settings');
    const data = await res.json();

    $('#settingsNvmBin').value = data.claudeCli?.nvmBin || '';
    $('#settingsCliFlags').value = (data.claudeCli?.flags || []).join(' ');
    $('#settingsModel').value = data.model?.default || '';
    $('#settingsPort').value = data.server?.port || 4002;
  } catch (e) {
    console.error('설정 로드 실패:', e);
  }
}

async function saveSettingsForm() {
  const newSettings = {
    claudeCli: {
      nvmBin: $('#settingsNvmBin').value.trim(),
      flags: ['--dangerously-skip-permissions', '--print']
    },
    model: {
      default: $('#settingsModel').value
    },
    server: {
      port: parseInt($('#settingsPort').value, 10) || 4002
    }
  };

  try {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newSettings)
    });
    const result = await res.json();
    if (result.success) {
      alert('✅ 설정이 저장되었습니다!');
    } else {
      alert('❌ 저장 실패: ' + (result.error || ''));
    }
  } catch (e) {
    alert('❌ 설정 저장 실패');
  }
}

async function detectClaudeCli() {
  const resultDiv = $('#detectResult');
  resultDiv.innerHTML = '<span class="detect-loading">🔍 감지 중...</span>';

  try {
    const res = await fetch('/api/settings/detect-claude');
    const data = await res.json();

    if (!data.candidates || data.candidates.length === 0) {
      resultDiv.innerHTML = '<span class="detect-empty">❌ Claude CLI를 찾을 수 없습니다.</span>';
      return;
    }

    resultDiv.innerHTML = data.candidates.map(c => `
      <div class="detect-candidate" onclick="selectDetectedPath('${escapeAttr(c.nvmBin)}')">
        <span class="detect-method">${escapeHtml(c.method)}</span>
        <span class="detect-path">${escapeHtml(c.nvmBin)}</span>
      </div>
    `).join('');
  } catch (e) {
    resultDiv.innerHTML = '<span class="detect-empty">❌ 감지 실패</span>';
  }
}

function selectDetectedPath(nvmBin) {
  $('#settingsNvmBin').value = nvmBin;
  $('#detectResult').innerHTML = `<span class="detect-selected">✅ 선택됨: ${escapeHtml(nvmBin)}</span>`;
}

// ========== Import Session ==========
let importPanelIndex = null;
let importPreviewData = null; // { projectId, claudeSessionId }

function openImportModal(panelIndex) {
  const panel = panels[panelIndex];
  if (!panel || !panel.projectId) {
    alert('먼저 프로젝트를 선택하세요.');
    return;
  }

  importPanelIndex = panelIndex;
  $('#importSessionModal').classList.remove('hidden');
  $('#importSessionList').innerHTML = '<div class="import-session-empty">로딩 중...</div>';

  loadExistingSessions(panel.projectId);
}

function closeImportModal() {
  $('#importSessionModal').classList.add('hidden');
  importPanelIndex = null;
}

async function loadExistingSessions(projectId) {
  try {
    const res = await fetch(`/api/existing-sessions/${projectId}`);
    const sessions = await res.json();

    if (!sessions || sessions.length === 0) {
      $('#importSessionList').innerHTML = '<div class="import-session-empty">가져올 수 있는 세션이 없습니다.</div>';
      return;
    }

    $('#importSessionList').innerHTML = sessions.map(s => {
      const date = new Date(s.timestamp).toLocaleString('ko-KR', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit'
      });
      return `
        <div class="import-session-item" onclick="previewImportSession('${escapeAttr(s.claudeSessionId)}')">
          <div class="import-session-message">${escapeHtml(s.firstMessage)}</div>
          <div class="import-session-meta">
            <span>📅 ${date}</span>
            <span>💬 ${s.messageCount}개</span>
            <span class="badge">${s.claudeSessionId.substring(0, 8)}…</span>
          </div>
        </div>
      `;
    }).join('');
  } catch (e) {
    console.error('기존 세션 목록 로드 실패:', e);
    $('#importSessionList').innerHTML = '<div class="import-session-empty">⚠️ 로드 실패</div>';
  }
}

async function previewImportSession(claudeSessionId) {
  if (importPanelIndex === null) return;
  const panel = panels[importPanelIndex];
  if (!panel) return;

  importPreviewData = { projectId: panel.projectId, claudeSessionId };

  // 가져오기 모달 닫고 미리보기 모달 열기
  $('#importSessionModal').classList.add('hidden');
  $('#previewSessionModal').classList.remove('hidden');
  $('#previewSessionMessages').innerHTML = '<div class="import-session-empty">로딩 중...</div>';

  try {
    const res = await fetch(`/api/existing-sessions/${panel.projectId}/${claudeSessionId}/messages`);
    const messages = await res.json();

    if (!messages || messages.length === 0) {
      $('#previewSessionMessages').innerHTML = '<div class="import-session-empty">메시지가 없습니다.</div>';
      return;
    }

    $('#previewSessionMessages').innerHTML = messages.map(m => {
      const time = new Date(m.timestamp).toLocaleTimeString('ko-KR', {
        hour: '2-digit', minute: '2-digit'
      });
      const content = escapeHtml(m.content.length > 500 ? m.content.substring(0, 500) + '…' : m.content);
      return `
        <div class="preview-msg ${m.role}">
          <div class="preview-msg-bubble">${content}</div>
          <div class="preview-msg-time">${time}</div>
        </div>
      `;
    }).join('');
  } catch (e) {
    console.error('미리보기 로드 실패:', e);
    $('#previewSessionMessages').innerHTML = '<div class="import-session-empty">⚠️ 로드 실패</div>';
  }
}

function closePreviewModal() {
  $('#previewSessionModal').classList.add('hidden');
  importPreviewData = null;
}

function backToImportList() {
  $('#previewSessionModal').classList.add('hidden');
  $('#importSessionModal').classList.remove('hidden');
}

async function confirmImportSession() {
  if (!importPreviewData || importPanelIndex === null) return;

  const btn = $('#confirmImportBtn');
  btn.disabled = true;
  btn.textContent = '가져오는 중...';

  try {
    const res = await fetch('/api/import-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(importPreviewData)
    });
    const session = await res.json();

    if (session.error) {
      alert('가져오기 실패: ' + session.error);
      return;
    }

    // 패널에 세션 추가 & 선택
    const panel = panels[importPanelIndex];
    panel.sessions.push(session);
    panel.sessionId = session.id;
    updatePanelSessionSelect(importPanelIndex);
    renderPanelMessages(importPanelIndex);

    closePreviewModal();
    closeImportModal();
  } catch (e) {
    console.error('가져오기 실패:', e);
    alert('가져오기 실패');
  } finally {
    btn.disabled = false;
    btn.textContent = '📥 가져오기';
  }
}

// Import modal event listeners
document.addEventListener('DOMContentLoaded', () => {
  $('#closeImportModalBtn').onclick = closeImportModal;
  $('#importSessionModal').addEventListener('click', (e) => {
    if (e.target === $('#importSessionModal')) closeImportModal();
  });

  $('#closePreviewModalBtn').onclick = closePreviewModal;
  $('#backToImportBtn').onclick = backToImportList;
  $('#confirmImportBtn').onclick = confirmImportSession;
  $('#previewSessionModal').addEventListener('click', (e) => {
    if (e.target === $('#previewSessionModal')) closePreviewModal();
  });
});
