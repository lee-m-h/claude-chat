const express = require('express');
const { spawn, execSync } = require('child_process');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
require('dotenv').config();

const app = express();
const PORT = 4002;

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

app.use(cors());
app.use(express.json());
app.use(express.static('.'));

// ========== Claude CLI 자동 감지 ==========

function getConfig() {
  const nodePath = process.execPath;
  let claudeCli = '';

  // 1) process.execPath 기반
  if (!claudeCli) {
    const nodeDir = path.dirname(process.execPath);
    const guess = path.join(nodeDir, '..', 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    if (fs.existsSync(guess)) claudeCli = guess;
  }

  // 2) which claude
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

  // 3) NVM 경로 탐색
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

  // 4) 일반적인 경로 후보들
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

  return { nodePath, claudeCli };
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

  const claudeArgs = [
    config.claudeCli,
    ...sessionFlag,
    '--dangerously-skip-permissions',
    '--print',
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

// ========== 서버 시작 ==========

app.listen(PORT, () => {
  const config = getConfig();
  console.log(`💬 Claude Chat 서버 실행 중: http://localhost:${PORT}`);
  console.log(`   프로젝트 수: ${loadProjects().projects.length}`);
  console.log(`   Claude CLI: ${config.claudeCli || '미감지'}`);
});
