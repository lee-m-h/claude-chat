// ========== State ==========
let projects = [];
let currentProjectId = null;
let currentSessionId = null;
let sessions = [];
let isStreaming = false;

// ========== DOM ==========
const $ = (sel) => document.querySelector(sel);
const projectList = $('#projectList');
const emptyState = $('#emptyState');
const chatArea = $('#chatArea');
const tabsList = $('#tabsList');
const messagesDiv = $('#messages');
const messageInput = $('#messageInput');
const sendBtn = $('#sendBtn');

// ========== Init ==========
document.addEventListener('DOMContentLoaded', () => {
  loadTheme();
  loadProjects();
  setupEvents();
});

function setupEvents() {
  $('#addProjectBtn').onclick = openProjectModal;
  $('#closeModalBtn').onclick = closeProjectModal;
  $('#cancelModalBtn').onclick = closeProjectModal;
  $('#confirmProjectBtn').onclick = addProject;
  $('#newSessionBtn').onclick = createNewSession;
  $('#toggleThemeBtn').onclick = toggleTheme;
  $('#settingsBtn').onclick = openSettings;
  $('#closeSettingsBtn').onclick = closeSettings;
  sendBtn.onclick = sendMessage;

  messageInput.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === 'Enter') {
      e.preventDefault();
      sendMessage();
    }
  });

  // Auto-resize textarea
  messageInput.addEventListener('input', () => {
    messageInput.style.height = 'auto';
    messageInput.style.height = Math.min(messageInput.scrollHeight, 200) + 'px';
  });

  // Click outside modal
  $('#projectModal').addEventListener('click', (e) => {
    if (e.target === $('#projectModal')) closeProjectModal();
  });
  $('#settingsModal').addEventListener('click', (e) => {
    if (e.target === $('#settingsModal')) closeSettings();
  });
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

// ========== Projects ==========
async function loadProjects() {
  try {
    const res = await fetch('/api/projects');
    projects = await res.json();
    renderProjects();
  } catch (e) {
    console.error('프로젝트 로드 실패:', e);
  }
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
  currentProjectId = id;
  currentSessionId = null;
  renderProjects();

  // 세션 로드
  try {
    const res = await fetch(`/api/sessions/${id}`);
    sessions = await res.json();
  } catch (e) {
    sessions = [];
  }

  emptyState.classList.add('hidden');
  chatArea.classList.remove('hidden');

  if (sessions.length > 0) {
    selectSession(sessions[sessions.length - 1].id);
  } else {
    // 자동으로 첫 세션 생성
    await createNewSession();
  }

  renderSessionTabs();
}

async function deleteProject(id, event) {
  event.stopPropagation();
  if (!confirm('프로젝트를 삭제하시겠습니까?')) return;

  try {
    await fetch(`/api/projects/${id}`, { method: 'DELETE' });
    if (currentProjectId === id) {
      currentProjectId = null;
      currentSessionId = null;
      emptyState.classList.remove('hidden');
      chatArea.classList.add('hidden');
    }
    loadProjects();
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

// ========== Sessions ==========
function renderSessionTabs() {
  tabsList.innerHTML = sessions.map(s => `
    <div class="session-tab ${s.id === currentSessionId ? 'active' : ''}" onclick="selectSession('${s.id}')">
      <span>${escapeHtml(s.name)}</span>
      <span class="tab-close" onclick="deleteSession('${s.id}', event)">&times;</span>
    </div>
  `).join('');
}

function selectSession(id) {
  currentSessionId = id;
  renderSessionTabs();
  renderMessages();
}

async function createNewSession() {
  if (!currentProjectId) return;

  try {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: currentProjectId })
    });
    const session = await res.json();
    sessions.push(session);
    selectSession(session.id);
    renderSessionTabs();
  } catch (e) {
    console.error('세션 생성 실패:', e);
  }
}

async function deleteSession(id, event) {
  event.stopPropagation();
  if (sessions.length <= 1) {
    alert('마지막 세션은 삭제할 수 없습니다.');
    return;
  }

  try {
    await fetch(`/api/sessions/${id}`, { method: 'DELETE' });
    sessions = sessions.filter(s => s.id !== id);
    if (currentSessionId === id) {
      selectSession(sessions[sessions.length - 1].id);
    }
    renderSessionTabs();
  } catch (e) {
    console.error('세션 삭제 실패:', e);
  }
}

// ========== Messages ==========
function renderMessages() {
  const session = sessions.find(s => s.id === currentSessionId);
  if (!session || !session.messages || session.messages.length === 0) {
    messagesDiv.innerHTML = `
      <div class="empty-state" style="padding: 40px 0;">
        <div class="empty-icon" style="font-size: 48px;">🤖</div>
        <p style="color: var(--text-muted);">Claude와 대화를 시작하세요!</p>
      </div>
    `;
    return;
  }

  messagesDiv.innerHTML = session.messages.map(m => renderMessage(m)).join('');
  scrollToBottom();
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
  // 코드블록 처리
  let result = escapeHtml(text);

  // ```언어\n코드\n``` → <pre><code>
  result = result.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    return `<pre><code class="language-${lang}">${code}</code></pre>`;
  });

  // 인라인 코드 `code`
  result = result.replace(/`([^`]+)`/g, '<code>$1</code>');

  // **bold**
  result = result.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  return result;
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    messagesDiv.scrollTop = messagesDiv.scrollHeight;
  });
}

// ========== Chat ==========
async function sendMessage() {
  const message = messageInput.value.trim();
  if (!message || isStreaming || !currentProjectId || !currentSessionId) return;

  isStreaming = true;
  sendBtn.disabled = true;
  messageInput.value = '';
  messageInput.style.height = 'auto';

  // 사용자 메시지 추가
  const session = sessions.find(s => s.id === currentSessionId);
  if (session) {
    if (!session.messages) session.messages = [];
    session.messages.push({
      role: 'user',
      content: message,
      timestamp: new Date().toISOString()
    });
  }
  renderMessages();

  // 스트리밍 인디케이터 추가
  const streamingMsg = document.createElement('div');
  streamingMsg.className = 'message assistant';
  streamingMsg.innerHTML = `
    <div class="message-bubble">
      <div class="streaming-indicator">
        <div class="dot"></div>
        <div class="dot"></div>
        <div class="dot"></div>
      </div>
    </div>
  `;
  messagesDiv.appendChild(streamingMsg);
  scrollToBottom();

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: currentProjectId,
        sessionId: currentSessionId,
        message
      })
    });

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let buffer = '';
    let currentEvent = 'message'; // 현재 SSE 이벤트 타입 추적

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // SSE 파싱
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('event: ')) {
          currentEvent = line.slice(7).trim();
        } else if (line.startsWith('data: ')) {
          const jsonStr = line.slice(6);
          if (currentEvent === 'done' || currentEvent === 'error') {
            // done/error 이벤트의 data는 텍스트 콘텐츠가 아님 — 스킵
            currentEvent = 'message';
            continue;
          }
          try {
            const text = JSON.parse(jsonStr);
            if (typeof text === 'string') {
              fullText += text;

              // 스트리밍 메시지 업데이트
              const formatted = formatAssistantMessage(fullText);
              streamingMsg.querySelector('.message-bubble').innerHTML = formatted;
              scrollToBottom();
            }
          } catch (e) {}
          currentEvent = 'message';
        }
      }
    }

    // 세션에 응답 저장 (로컬)
    if (session && fullText) {
      session.messages.push({
        role: 'assistant',
        content: fullText,
        timestamp: new Date().toISOString()
      });
    }

    // 스트리밍 메시지를 최종 렌더링으로 교체
    renderMessages();

  } catch (e) {
    console.error('채팅 실패:', e);
    streamingMsg.querySelector('.message-bubble').innerHTML =
      `<span style="color:var(--danger)">⚠️ 오류가 발생했습니다: ${escapeHtml(e.message)}</span>`;
  } finally {
    isStreaming = false;
    sendBtn.disabled = false;
    messageInput.focus();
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
    if (currentProjectId === id) {
      currentProjectId = null;
      currentSessionId = null;
      emptyState.classList.remove('hidden');
      chatArea.classList.add('hidden');
    }
    await loadProjects();
    loadSettingsProjectList();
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
