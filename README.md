# Claude Chat 💬

[Claude Code](https://docs.anthropic.com/en/docs/claude-code) CLI를 웹 UI로 감싼 멀티 프로젝트 채팅 앱.

여러 프로젝트를 동시에 열어놓고 Claude Code와 대화할 수 있습니다.

![Layout](https://img.shields.io/badge/layout-1%20%7C%202%20%7C%203%20%7C%204%20%7C%202×2-blue)

## 주요 기능

- **멀티 패널 레이아웃** — 1열 / 2열 / 3열 / 4열 / 2×2 분할
- **패널별 독립 프로젝트** — 각 패널에서 다른 프로젝트로 동시 작업
- **세션 관리** — 프로젝트별 다중 세션, Claude Code의 `--session-id` / `--resume` 지원
- **SSE 스트리밍** — 실시간 응답 표시
- **다크/라이트 모드** — 토글 지원
- **설정 UI** — Claude CLI 경로 자동 감지, 모델 선택, 포트 설정
- **폴더 탐색기** — 프로젝트 추가 시 GUI로 폴더 선택
- **사이드바 접기** — 화면 공간 극대화

## 사전 요구사항

- **Node.js** 18+
- **Claude Code CLI** (`npm install -g @anthropic-ai/claude-code`)
  - Claude Code에 로그인되어 있어야 합니다 (`claude` 명령어로 확인)

## 설치 & 실행

```bash
git clone https://github.com/lee-m-h/claude-chat.git
cd claude-chat
npm install
npm start
```

브라우저에서 `http://localhost:4002` 접속.

## 사용법

### 1. 프로젝트 추가
사이드바 `+ 추가` 또는 `⚙️ 설정 > 📦 프로젝트`에서:
- 프로젝트 이름 입력
- 폴더 탐색기로 프로젝트 경로 선택

### 2. 레이아웃 선택
상단 레이아웃 바에서 원하는 분할 방식 클릭:
| 아이콘 | 설명 |
|--------|------|
| ▢ | 1열 (단일 채팅) |
| ▢▢ | 2열 (좌/우) |
| ▢▢▢ | 3열 |
| ▢▢▢▢ | 4열 |
| ▦ | 2×2 (4분할) |

### 3. 패널에서 프로젝트 선택
각 패널 상단의 드롭다운에서 프로젝트와 세션을 선택하고 대화를 시작하세요.

- **⌘+Enter** — 메시지 전송
- **+ 버튼** — 새 세션 생성

### 4. 설정
`⚙️` 버튼 → 환경설정 탭:
- **NVM bin 경로** — 자동 감지 또는 수동 입력
- **기본 모델** — Claude 기본 / Sonnet / Opus
- **포트** — 서버 포트 변경 (재시작 필요)

## 환경변수 (.env)

선택적으로 `.env` 파일로 설정을 오버라이드할 수 있습니다:

```env
PORT=4002
```

## 기술 스택

- **Backend**: Express.js, Claude Code CLI (`--print` 모드)
- **Frontend**: Vanilla JS, CSS Grid
- **통신**: SSE (Server-Sent Events)

## 구조

```
claude-chat/
├── server.js      # Express 서버, Claude CLI 스폰, SSE 스트리밍
├── index.html     # 메인 UI
├── app.js         # 클라이언트 (패널 관리, SSE 파싱)
├── style.css      # 다크/라이트 모드 스타일
├── data/          # 프로젝트, 세션, 설정 데이터 (gitignore)
└── package.json
```

## 참고

- Claude Code CLI가 `--print` 모드로 실행되므로 **permission 프롬프트 없이** 동작합니다 (`--dangerously-skip-permissions`).
- 데이터는 로컬 `data/` 폴더에 JSON으로 저장됩니다.
- 세션은 Claude Code의 세션 시스템을 사용하므로, 대화 히스토리가 유지됩니다.

## License

MIT
