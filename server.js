const express = require('express');
const { spawn, execSync } = require('child_process');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
require('dotenv').config();

const app = express();

// 전역 에러 핸들러
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

// 데이터 파일 경로
const DATA_DIR = path.join(__dirname, 'data');
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

app.use(cors());
app.use(express.json());
app.use(express.static('.'));

// ========== 설정 관리 ==========

const DEFAULT_SETTINGS = {
  claudeCli: {
    nvmBin: '',       // 비워두면 자동 감지
    flags: ['--dangerously-skip-permissions', '--print']
  },
  model: {
    default: ''       // 비워두면 Claude 기본 모델
  },
  server: {
    port: 4002
  }
};

// 설정 로드 (메모리에 캐시)
let settings = loadSettings();

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      return mergeDeep(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), data);
    }
  } catch (err) {
    console.error('설정 파일 로드 실패:', err.message);
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(DEFAULT_SETTINGS, null, 2));
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
}

function saveSettings(newSettings) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(newSettings, null, 2));
  settings = newSettings;
}

function mergeDeep(target, source) {
  for (const key of Object.keys(source)) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      if (!target[key]) target[key] = {};
      mergeDeep(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
  return target;
}

// ========== Claude CLI 자동 감지 ==========

function getConfig() {
  const nvmBin = process.env.NVM_BIN || settings.claudeCli.nvmBin || DEFAULT_SETTINGS.claudeCli.nvmBin;
  const nodePath = process.execPath;
  let claudeCli = '';

  // 1) 설정된 nvmBin 기반
  if (nvmBin) {
    const fromNvm = path.resolve(nvmBin, '..', 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    if (fs.existsSync(fromNvm)) claudeCli = fromNvm;
  }

  // 2) process.execPath 기반
  if (!claudeCli) {
    const nodeDir = path.dirname(process.execPath);
    const guess = path.join(nodeDir, '..', 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    if (fs.existsSync(guess)) claudeCli = guess;
  }

  // 3) which claude
  if (!claudeCli) {
    try {
      const whichResult = execSync('which claude 2>/dev/null', { encoding: 'utf8' }).trim();
      if (whichResult && fs.existsSync(whichResult)) {
        const realPath = fs.realpathSync(whichResult);
        if (realPath.endsWith('.js')) {
          claudeCli = realPath;
        } else {
          const binDir = path.dirname(realPath);
          const cliFromBin = path.join(binDir, '..', 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
          if (fs.existsSync(cliFromBin)) claudeCli = cliFromBin;
        }
      }
    } catch (e) {}
  }

  // 4) NVM 경로 탐색
  if (!claudeCli) {
    const homeDir = process.env.HOME || os.homedir();
    const nvmDir = path.join(homeDir, '.nvm', 'versions', 'node');
    try {
      if (fs.existsSync(nvmDir)) {
        const versions = fs.readdirSync(nvmDir).sort().reverse();
        for (const ver of versions) {
          const cliPath = path.join(nvmDir, ver, 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
          if (fs.existsSync(cliPath)) { claudeCli = cliPath; break; }
        }
      }
    } catch (e) {}
  }

  // 5) 일반적인 경로 후보들
  if (!claudeCli) {
    const homeDir = process.env.HOME || os.homedir();
    const commonPaths = [
      path.join(homeDir, '.local', 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'),
      '/usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js',
      '/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/cli.js',
    ];
    for (const p of commonPaths) {
      if (fs.existsSync(p)) { claudeCli = p; break; }
    }
  }

  if (!claudeCli) {
    console.warn('⚠️ Claude CLI를 찾을 수 없습니다.');
  }

  const claudeFlags = settings.claudeCli.flags || DEFAULT_SETTINGS.claudeCli.flags;
  const modelDefault = settings.model.default || '';
  const port = parseInt(process.env.PORT, 10) || settings.server.port || DEFAULT_SETTINGS.server.port;

  return { nvmBin, nodePath, claudeCli, claudeFlags, modelDefault, port };
}

// Claude CLI 자동 감지
function detectClaudeCli() {
  const candidates = [];

  // 1. which claude
  try {
    const whichResult = execSync('which claude 2>/dev/null', { encoding: 'utf8' }).trim();
    if (whichResult) {
      const binDir = path.dirname(whichResult);
      candidates.push({ nvmBin: binDir, method: 'which claude', path: whichResult });
    }
  } catch (e) {}

  // 2. nvm 경로들
  const homeDir = process.env.HOME || os.homedir();
  const nvmDir = path.join(homeDir, '.nvm/versions/node');
  try {
    if (fs.existsSync(nvmDir)) {
      const versions = fs.readdirSync(nvmDir).sort().reverse();
      for (const ver of versions) {
        const binPath = path.join(nvmDir, ver, 'bin');
        const cliPath = path.join(nvmDir, ver, 'lib/node_modules/@anthropic-ai/claude-code/cli.js');
        if (fs.existsSync(cliPath)) {
          candidates.push({ nvmBin: binPath, method: `nvm ${ver}`, path: cliPath });
        }
      }
    }
  } catch (e) {}

  // 3. 글로벌 npm
  try {
    const npmRoot = execSync('npm root -g 2>/dev/null', { encoding: 'utf8' }).trim();
    const globalCli = path.join(npmRoot, '@anthropic-ai/claude-code/cli.js');
    if (fs.existsSync(globalCli)) {
      candidates.push({ nvmBin: path.dirname(path.dirname(npmRoot)), method: 'npm global', path: globalCli });
    }
  } catch (e) {}

  return candidates;
}

// ========== 데이터 로드/저장 ==========

function loadProjects() {
  try {
    if (fs.existsSync(PROJECTS_FILE)) {
      return JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf8'));
    }
  } catch (e) {}
  const data = { projects: [] };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(data, null, 2));
  return data;
}

function saveProjects(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(data, null, 2));
}

function loadSessions() {
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      return JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    }
  } catch (e) {}
  const data = { sessions: [] };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(data, null, 2));
  return data;
}

function saveSessions(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(data, null, 2));
}

// ========== 폴더 탐색 API ==========

const BROWSE_EXCLUDE = new Set([
  'node_modules', 'dist', '.git', '.svn', '.hg',
  '__pycache__', '.cache', '.next', '.nuxt', 'build',
  'coverage', '.DS_Store', 'vendor', 'bower_components'
]);

app.get('/api/browse', (req, res) => {
  let targetPath = req.query.path || os.homedir();

  if (targetPath.startsWith('~')) {
    targetPath = path.join(os.homedir(), targetPath.slice(1));
  }
  targetPath = path.resolve(targetPath);

  try {
    const stat = fs.statSync(targetPath);
    if (!stat.isDirectory()) {
      return res.status(400).json({ error: '디렉터리가 아닙니다.' });
    }

    const entries = fs.readdirSync(targetPath, { withFileTypes: true });
    const folders = entries
      .filter(e => {
        if (!e.isDirectory()) return false;
        if (e.name.startsWith('.')) return false;
        if (BROWSE_EXCLUDE.has(e.name)) return false;
        return true;
      })
      .map(e => e.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

    res.json({ current: targetPath, folders });
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ error: '경로를 찾을 수 없습니다.' });
    if (err.code === 'EACCES') return res.status(403).json({ error: '접근 권한이 없습니다.' });
    res.status(500).json({ error: err.message });
  }
});

// ========== 프로젝트 API ==========

app.get('/api/projects', (req, res) => {
  const data = loadProjects();
  res.json(data.projects);
});

app.post('/api/projects', (req, res) => {
  const { name, path: projectPath } = req.body;
  if (!name || !projectPath) {
    return res.status(400).json({ error: '이름과 경로는 필수입니다.' });
  }

  const data = loadProjects();
  const id = crypto.randomUUID();
  data.projects.push({ id, name, path: projectPath, createdAt: new Date().toISOString() });
  saveProjects(data);
  res.json({ success: true, id });
});

app.delete('/api/projects/:id', (req, res) => {
  const data = loadProjects();
  const index = data.projects.findIndex(p => p.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: 'Project not found' });

  data.projects.splice(index, 1);
  saveProjects(data);

  // 관련 세션도 삭제
  const sessData = loadSessions();
  sessData.sessions = sessData.sessions.filter(s => s.projectId !== req.params.id);
  saveSessions(sessData);

  res.json({ success: true });
});

// ========== 세션 API ==========

app.get('/api/sessions/:projectId', (req, res) => {
  const data = loadSessions();
  const sessions = data.sessions.filter(s => s.projectId === req.params.projectId);
  res.json(sessions);
});

app.post('/api/sessions', (req, res) => {
  const { projectId, name } = req.body;
  if (!projectId) return res.status(400).json({ error: 'projectId는 필수입니다.' });

  const data = loadSessions();
  const session = {
    id: crypto.randomUUID(),
    projectId,
    name: name || `세션 ${data.sessions.filter(s => s.projectId === projectId).length + 1}`,
    claudeSessionId: crypto.randomUUID(),
    messages: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  data.sessions.push(session);
  saveSessions(data);
  res.json(session);
});

app.delete('/api/sessions/:id', (req, res) => {
  const data = loadSessions();
  const index = data.sessions.findIndex(s => s.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: 'Session not found' });
  data.sessions.splice(index, 1);
  saveSessions(data);
  res.json({ success: true });
});

// ========== 채팅 API (SSE 스트리밍) ==========

app.post('/api/chat', (req, res) => {
  const { projectId, sessionId, message } = req.body;

  if (!projectId || !sessionId || !message) {
    return res.status(400).json({ error: 'projectId, sessionId, message는 필수입니다.' });
  }

  // 프로젝트 확인
  const projects = loadProjects();
  const project = projects.projects.find(p => p.id === projectId);
  if (!project) return res.status(404).json({ error: 'Project not found' });

  // 세션 확인
  const sessData = loadSessions();
  const session = sessData.sessions.find(s => s.id === sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  // 메시지 저장
  session.messages.push({
    role: 'user',
    content: message,
    timestamp: new Date().toISOString()
  });
  session.updatedAt = new Date().toISOString();
  saveSessions(sessData);

  const config = getConfig();
  if (!config.claudeCli) {
    return res.status(500).json({ error: 'Claude CLI를 찾을 수 없습니다.' });
  }

  // SSE 헤더
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  // Claude CLI 실행
  // 첫 메시지면 --session-id, 이후는 --resume
  const isFirstMessage = session.messages.filter(m => m.role === 'assistant').length === 0;
  const sessionFlag = isFirstMessage
    ? ['--session-id', session.claudeSessionId]
    : ['--resume', session.claudeSessionId];

  // model.default가 설정되면 --model 플래그 추가
  const modelFlags = config.modelDefault ? ['--model', config.modelDefault] : [];

  const claudeArgs = [
    config.claudeCli,
    ...sessionFlag,
    ...config.claudeFlags,
    ...modelFlags,
    '-p', message
  ];

  const claude = spawn(config.nodePath, claudeArgs, {
    cwd: project.path,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '0' }
  });

  let fullOutput = '';
  let claudeDone = false;

  // 클라이언트가 실제로 연결을 끊었을 때만 kill (res 기반 — req.close는 POST body 완료 시 즉시 발생함)
  res.on('close', () => {
    if (!claudeDone) {
      claude.kill('SIGTERM');
    }
  });

  claude.stdout.on('data', (data) => {
    const text = data.toString();
    fullOutput += text;
    // SSE 이벤트 전송
    const encoded = JSON.stringify(text);
    res.write(`data: ${encoded}\n\n`);
  });

  claude.stderr.on('data', (data) => {
    const text = data.toString();
    console.error(`[Chat Error] ${text}`);
    // 에러도 클라이언트에 전송
    res.write(`event: error\ndata: ${JSON.stringify(text)}\n\n`);
  });

  claude.on('error', (err) => {
    console.error('Spawn error:', err);
    res.write(`event: error\ndata: ${JSON.stringify(err.message)}\n\n`);
    res.write('event: done\ndata: {}\n\n');
    res.end();
  });

  claude.on('close', (code) => {
    claudeDone = true;
    // 응답 메시지 저장
    const sessData2 = loadSessions();
    const sess2 = sessData2.sessions.find(s => s.id === sessionId);
    if (sess2) {
      sess2.messages.push({
        role: 'assistant',
        content: fullOutput,
        timestamp: new Date().toISOString()
      });
      sess2.updatedAt = new Date().toISOString();
      saveSessions(sessData2);
    }

    res.write(`event: done\ndata: {"code":${code}}\n\n`);
    res.end();
  });

  // 클라이언트 연결 끊기는 위에서 처리
});

// ========== 기존 Claude Code 세션 가져오기 API ==========

// Claude Code 경로 인코딩: /를 -로 변환
function encodeProjectPath(projectPath) {
  return projectPath.replace(/\//g, '-');
}

// assistant content 파싱
function parseAssistantContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(block => {
    if (block.type === 'text') return block.text;
    if (block.type === 'tool_use') return `\n📎 [${block.name}] ${block.input?.command || block.input?.file_path || JSON.stringify(block.input).substring(0, 100)}\n`;
    return '';
  }).join('');
}

// user content 파싱
function parseUserContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(block => {
      if (block.type === 'tool_result') return `📋 [결과] ${(typeof block.content === 'string' ? block.content : '').substring(0, 200)}`;
      if (block.type === 'text') return block.text;
      return '';
    }).filter(Boolean).join('\n');
  }
  return '';
}

// JSONL 파일에서 첫 user 메시지와 메시지 수를 빠르게 읽기 (전체 파싱 X)
function getSessionSummary(filePath) {
  return new Promise((resolve) => {
    const readline = require('readline');
    const fileStream = fs.createReadStream(filePath, { encoding: 'utf8' });
    const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

    let firstMessage = null;
    let firstTimestamp = null;
    let messageCount = 0;

    rl.on('line', (line) => {
      if (!line.trim()) return;
      try {
        const obj = JSON.parse(line);
        if (obj.isSidechain) return;
        if (obj.type === 'user' || obj.type === 'assistant') {
          messageCount++;
          if (!firstMessage && obj.type === 'user') {
            const content = parseUserContent(obj.message?.content);
            if (content && content.trim()) {
              firstMessage = content.trim().substring(0, 100);
              firstTimestamp = obj.timestamp;
            }
          }
        }
      } catch (e) { /* skip invalid lines */ }
    });

    rl.on('close', () => {
      resolve({ firstMessage, timestamp: firstTimestamp, messageCount });
    });

    rl.on('error', () => {
      resolve({ firstMessage: null, timestamp: null, messageCount: 0 });
    });
  });
}

// JSONL 파일 전체 파싱 → messages 배열
function parseSessionMessages(filePath) {
  return new Promise((resolve) => {
    const readline = require('readline');
    const fileStream = fs.createReadStream(filePath, { encoding: 'utf8' });
    const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });
    const messages = [];

    rl.on('line', (line) => {
      if (!line.trim()) return;
      try {
        const obj = JSON.parse(line);
        if (obj.isSidechain) return;
        if (obj.type !== 'user' && obj.type !== 'assistant') return;

        let content = '';
        if (obj.type === 'user') {
          content = parseUserContent(obj.message?.content);
        } else {
          content = parseAssistantContent(obj.message?.content);
        }

        if (content && content.trim()) {
          messages.push({
            role: obj.message?.role || obj.type,
            content: content.trim(),
            timestamp: obj.timestamp
          });
        }
      } catch (e) { /* skip */ }
    });

    rl.on('close', () => resolve(messages));
    rl.on('error', () => resolve([]));
  });
}

// GET /api/existing-sessions/:projectId — 기존 Claude Code 세션 목록
app.get('/api/existing-sessions/:projectId', async (req, res) => {
  try {
    const projects = loadProjects();
    const project = projects.projects.find(p => p.id === req.params.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const encodedPath = encodeProjectPath(project.path);
    const claudeDir = path.join(os.homedir(), '.claude', 'projects', encodedPath);

    if (!fs.existsSync(claudeDir)) {
      return res.json([]);
    }

    const files = fs.readdirSync(claudeDir)
      .filter(f => f.endsWith('.jsonl') && !f.startsWith('agent-'));

    // 이미 가져온 세션 제외
    const sessData = loadSessions();
    const importedClaudeIds = new Set(
      sessData.sessions
        .filter(s => s.projectId === req.params.projectId)
        .map(s => s.claudeSessionId)
    );

    const results = [];
    for (const file of files) {
      const claudeSessionId = file.replace('.jsonl', '');
      if (importedClaudeIds.has(claudeSessionId)) continue;

      const filePath = path.join(claudeDir, file);
      const summary = await getSessionSummary(filePath);
      if (summary.firstMessage && summary.messageCount > 0) {
        results.push({
          claudeSessionId,
          firstMessage: summary.firstMessage,
          timestamp: summary.timestamp,
          messageCount: summary.messageCount
        });
      }
    }

    // 최신순 정렬
    results.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    res.json(results);
  } catch (err) {
    console.error('기존 세션 목록 조회 실패:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/existing-sessions/:projectId/:claudeSessionId/messages — 세션 메시지 조회
app.get('/api/existing-sessions/:projectId/:claudeSessionId/messages', async (req, res) => {
  try {
    const projects = loadProjects();
    const project = projects.projects.find(p => p.id === req.params.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const encodedPath = encodeProjectPath(project.path);
    const filePath = path.join(os.homedir(), '.claude', 'projects', encodedPath, `${req.params.claudeSessionId}.jsonl`);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Session file not found' });
    }

    const messages = await parseSessionMessages(filePath);
    res.json(messages);
  } catch (err) {
    console.error('세션 메시지 조회 실패:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/import-session — 세션 가져오기
app.post('/api/import-session', async (req, res) => {
  try {
    const { projectId, claudeSessionId } = req.body;
    if (!projectId || !claudeSessionId) {
      return res.status(400).json({ error: 'projectId와 claudeSessionId는 필수입니다.' });
    }

    const projects = loadProjects();
    const project = projects.projects.find(p => p.id === projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const encodedPath = encodeProjectPath(project.path);
    const filePath = path.join(os.homedir(), '.claude', 'projects', encodedPath, `${claudeSessionId}.jsonl`);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Session file not found' });
    }

    // 이미 가져온 세션인지 확인
    const sessData = loadSessions();
    const existing = sessData.sessions.find(s => s.claudeSessionId === claudeSessionId && s.projectId === projectId);
    if (existing) {
      return res.json(existing);
    }

    // JSONL 파싱
    const messages = await parseSessionMessages(filePath);
    if (messages.length === 0) {
      return res.status(400).json({ error: '빈 세션입니다.' });
    }

    // 세션 이름: 첫 user 메시지의 앞 30자
    const firstUserMsg = messages.find(m => m.role === 'user');
    const sessionName = firstUserMsg
      ? firstUserMsg.content.substring(0, 30) + (firstUserMsg.content.length > 30 ? '…' : '')
      : `가져온 세션`;

    const session = {
      id: crypto.randomUUID(),
      projectId,
      name: `📥 ${sessionName}`,
      claudeSessionId,  // 그대로 사용 → --resume 가능
      messages,
      createdAt: messages[0]?.timestamp || new Date().toISOString(),
      updatedAt: messages[messages.length - 1]?.timestamp || new Date().toISOString()
    };

    sessData.sessions.push(session);
    saveSessions(sessData);

    res.json(session);
  } catch (err) {
    console.error('세션 가져오기 실패:', err);
    res.status(500).json({ error: err.message });
  }
});

// ========== 설정 API ==========

// GET /api/settings — 현재 설정 반환
app.get('/api/settings', (req, res) => {
  res.json(settings);
});

// PUT /api/settings — 설정 저장 (즉시 반영)
app.put('/api/settings', (req, res) => {
  try {
    const incoming = req.body;
    const newSettings = mergeDeep(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), incoming);
    saveSettings(newSettings);
    res.json({ success: true, message: '설정이 저장되었습니다.' });
  } catch (err) {
    console.error('설정 저장 실패:', err);
    res.status(500).json({ error: '설정 저장 실패: ' + err.message });
  }
});

// GET /api/settings/detect-claude — Claude CLI 경로 자동 감지
app.get('/api/settings/detect-claude', (req, res) => {
  const candidates = detectClaudeCli();
  res.json({ candidates });
});

// ========== 서버 시작 ==========

const PORT = getConfig().port;

app.listen(PORT, () => {
  const config = getConfig();
  console.log(`💬 Claude Chat 서버 실행 중: http://localhost:${PORT}`);
  console.log(`   프로젝트 수: ${loadProjects().projects.length}`);
  console.log(`   Claude CLI: ${config.claudeCli || '미감지'}`);
  console.log(`   모델: ${config.modelDefault || '자동 (기본)'}`);
  console.log(`   설정 파일: ${SETTINGS_FILE}`);
});
