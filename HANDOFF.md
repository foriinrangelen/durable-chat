# 인수인계 문서 (HANDOFF)

> 이 문서만 읽고 다른 사람이나 다른 Claude 세션이 바로 이어서 작업할 수 있게 정리한 것입니다.
> 기능 설명(사용자 관점)은 [README.md](README.md), 이 문서는 **개발 관점**입니다.
> 마지막 정리: 2026-12-16

---

## 1. 한 줄 요약

삼성물산 건설부문 평택AX강의 **스태프 전용 실시간 채팅**. Cloudflare `durable-chat-template`에서 출발해
로그인·가입 코드·여러 채팅방·방 관리자·전체 관리자 대시보드·사진·고정·검색·알림·PWA까지 붙였습니다.
**Worker 하나**가 화면(정적 파일), API, WebSocket을 모두 처리합니다.

## 2. 지금 상태

| 항목 | 상태 |
| --- | --- |
| 로컬 개발 | 완료. `npm run dev`로 http://localhost:8787 에서 동작 |
| 자동 테스트 | 41개 통과 (`npm run check` = 타입 검사 + 테스트 + 배포 미리보기) |
| GitHub | 공개 저장소 https://github.com/foriinrangelen/durable-chat (`main` 브랜치) |
| 배포 | **배포됨** (2026-12-16, Worker 하나, `durable-chat.<계정 서브도메인>.workers.dev`. 정확한 주소는 `npx wrangler deploy` 출력에 있음, 계정 이름이 들어 있어 공개 문서에는 적지 않음). 가입 코드 secret 설정됨. 계정에 R2가 꺼져 있어서 사진 저장소는 **임시로 KV** (`src/server/images.ts`) |
| 배포 확인 | 개발 PC의 회사 네트워크에서는 `*.workers.dev`로 TCP 연결이 안 됨(DNS는 됨) → 다른 네트워크(휴대폰 데이터 등)에서 확인 필요. 아직 배포 서버에 `admin` 가입 전 |
| 코드 주석 | 모든 소스 파일에 한국어 주석(파일 머리말 + 함수·컴포넌트 설명) |

## 3. 기술 스택

| 영역 | 사용 기술 | 버전 | 비고 |
| --- | --- | --- | --- |
| 런타임 | Cloudflare Workers | compatibility_date 2025-10-08 | `wrangler.json` |
| 상태 저장 | Durable Objects (SQLite 저장소) | | `Chat`(방마다), `Auth`(1개) |
| 실시간 | partyserver / partysocket | 0.5.10 / 1.1.6 | 서버는 hibernate 모드 |
| 파일 저장 | **Workers KV** `durable-chat-images` (임시, 원래 R2) | | 첨부 사진, 방 로고. 넣고 꺼내는 곳은 `src/server/images.ts` 하나 |
| 화면 | React (UI 라이브러리 없음) | 19.2.1 | `src/client`, 직접 만든 `ui.tsx` |
| 스타일 | 순수 CSS 한 파일 | | `public/styles.css`, SUIT 글꼴, 포인트 색 `--primary` |
| 빌드 | esbuild | 0.27.0 | wrangler가 dev/deploy 때 자동 실행 → `public/dist` |
| 타입 | TypeScript | 5.9.3 | client/server/test 각각 tsconfig |
| 테스트 | vitest + @cloudflare/vitest-plugin | 4.1.12 / 1.11.3 | 실제 Workers 런타임(Miniflare)에서 실행 |
| 배포 도구 | wrangler | 4.136.1 | |
| 기타 | nanoid | 5.1.6 | 메시지 id |

디자인 방향: 처음엔 Ant Design을 썼다가 폐기하고 **lepisode.kr** 느낌(보라색 오로라 배경, 흰 카드, 남색 포인트 `#41539b`)으로 다시 만들었습니다. 모서리는 "조금만 둥글게"(radius 변수 xl 14 / lg 12 / md 10 / sm 8).

## 4. 아키텍처

```
브라우저 (React, public/dist/index.js)
  │  HTTPS: 정적 파일, /api/*, /img/*        WebSocket: /parties/chat/<방 id>
  ▼
Worker  src/server/index.ts  ── 요청마다 실행, 쿠키 확인, 권한 확인, 라우팅
  │
  ├─▶ Auth DO  (이름 "main", 1개)  src/server/auth.ts
  │      users / sessions / attempts(시도 제한) / rooms(방 목록) 테이블
  │      하루 한 번 alarm으로 만료 세션 정리
  │
  ├─▶ Chat DO  (방 id마다 1개)  src/server/chat.ts
  │      messages 테이블(내용, 사진, 고정, 수정 시각)
  │      WebSocket 연결·접속자·검색·이전 대화·고정
  │      RPC: stats(), dailyCounts(), roomChanged(), destroy(), onlineUsers(), kick()
  │
  └─▶ KV  IMAGES  (img/<uuid>.<확장자>, 메타데이터 contentType·uploader)  ← 임시. 원래 R2
```

### 4-1. 중요한 흐름

- **로그인**: `POST /api/login` → Auth DO `login()` (PBKDF2 해시 비교, 시도 제한) → 세션 토큰을 HttpOnly·SameSite=Strict 쿠키로. DB에는 토큰의 SHA-256만 저장.
- **채팅 연결**: 브라우저가 `/parties/chat/<id>`로 WebSocket 업그레이드 → Worker가 쿠키로 세션 확인 + 방이 있는지 확인 → 헤더를 붙여 Chat DO로 넘김
  - `x-chat-user` 아이디 (보낸 사람 이름은 **서버가** 정함, 클라이언트가 못 바꿈)
  - `x-chat-session` 세션 id(토큰 해시), `x-chat-expires` 만료 시각
  - `x-chat-manager` "1"이면 이 방의 방 관리자(만든 사람) 또는 전체 관리자 → 남의 메시지 삭제 가능
- **연결 끊기**: 로그아웃·계정 삭제·비밀번호 변경 때 Worker가 모든 방의 Chat DO에 `kick()` RPC → 해당 연결을 코드로 닫음

  | 코드 | 이유 | 화면 동작 |
  | --- | --- | --- |
  | 4001 | 로그아웃 | 로그인 화면 |
  | 4002 | 세션 만료 | 로그인 화면 |
  | 4003 | 계정 삭제 | 로그인 화면 |
  | 4004 | 비밀번호 변경·초기화 | 로그인 화면 |
  | 4005 | 방 삭제 | **로그아웃 없이** 방 목록으로 |

- **사진**: 브라우저에서 긴 변 1600px로 줄임(`image.ts`) → `POST /api/upload` (Content-Type image/*) → 사진 저장소(KV)에 `uploader` 메타데이터와 함께 저장 → 메시지에 키를 넣어 보내면 Chat DO가 "본인이 올린 것인지" 확인. `/img/*`는 로그인한 사람만 볼 수 있음.
- **방 삭제**: Auth DO에서 방 행 삭제 → Chat DO `destroy()`(연결을 4005로 닫고 저장소 전부 삭제, 사진 키 반환) → 사진 저장소에서 삭제(KV는 하나씩이라 50개씩 동시에).

### 4-2. 데이터 (SQLite)

Auth DO:
- `users(username PK, salt, hash, created_at, last_login)`: 아이디 비교는 `COLLATE NOCASE`
- `sessions(token_hash PK, username, expires_at)`: 7일
- `attempts(key PK, fails, first_at, locked_until)`: key는 `user:<아이디>`, `ip:<IP>`, `signup:<IP>`
- `rooms(id PK, title, logo, owner, created_at)`: 기본 방 `main`은 owner가 null(전체 관리자만 관리)

Chat DO (방마다):
- `messages(id PK, user, role, content, created_at, pinned_at, pinned_by, image, image_w, image_h, edited_at)`
- 예전 `memos` 테이블이 남아 있을 수 있으나 쓰지 않음(메모 기능 삭제됨)

### 4-3. API

| 메서드 · 경로 | 권한 | 내용 |
| --- | --- | --- |
| POST `/api/login`, `/api/signup`, `/api/logout` | 없음 / 가입 코드 | 로그인·가입·로그아웃 |
| GET `/api/me` | 로그인 | `{username, admin}`. **401일 때만** 클라이언트가 로그아웃 처리 |
| GET `/api/users` | 로그인 | 멘션 자동완성용 아이디 목록 |
| POST `/api/password` | 로그인 | 비밀번호 변경 |
| POST `/api/upload` | 로그인 | 사진 업로드 (image/* 본문) |
| GET/POST `/api/rooms` | 로그인 | 방 목록 / 방 만들기 |
| GET `/api/rooms/:id` | 로그인 | 방 정보 + `canEdit` |
| GET `/api/rooms/:id/manage` | 방 관리자·전체 관리자 | `{room, stats}` |
| POST `/api/rooms/:id`, `/api/rooms/:id/delete` | 방 관리자·전체 관리자 | 고치기·삭제 |
| GET `/api/admin/users`, `/api/admin/rooms`, `/api/admin/dashboard?tz=` | 전체 관리자 | 관리자 화면 데이터 |
| POST `/api/admin/reset`, `/delete`, `/unlock` | 전체 관리자 | 계정 관리 (다른 관리자 계정은 초기화·삭제 불가) |
| GET `/img/*` | 로그인 | 사진 (KV) |
| WS `/parties/chat/:id` | 로그인 | 채팅 |

JSON이 아닌 POST는 415로 거절(다른 사이트의 폼 전송 막기). WebSocket 메시지 형식은 `src/shared.ts`의 `ClientMessage`(보내는 것: add, edit, delete, pin, search, history), `Message`(받는 것: all, add, history, update, delete, pinned, room, search, presence, error)에 있습니다.

### 4-4. 권한

| 할 수 있는 것 | 일반 | 방 관리자(만든 사람) | 전체 관리자(`ADMIN_USERS`) |
| --- | --- | --- | --- |
| 방 만들기, 채팅, 고정 | O | O | O |
| 내 메시지 고치기(24시간)·지우기 | O | O | O |
| 남의 메시지 지우기 | X | 자기 방만 | 모든 방 |
| 방 이름·로고 고치기, 방 삭제 | X | 자기 방만 | 모든 방 |
| 전체 관리자 페이지 | X | X | O |

## 5. 파일 지도

```
src/shared.ts            서버·화면이 같이 쓰는 타입과 상수 (메시지 형식, 제한값, 끊김 코드)
src/server/index.ts      Worker: 라우팅, 쿠키, 권한, 업로드, 관리자 API, 방 API
src/server/auth.ts       Auth DO: 계정, 세션, 시도 제한, 방 목록
src/server/chat.ts       Chat DO: 채팅방 하나
src/server/admin.ts      ADMIN_USERS 확인
src/client/index.tsx     App: 로그인 여부, 주소(/, /r/:id, /admin), 맨 위 바, 방 관리 창
src/client/room.tsx      채팅방 화면 (소켓, 메시지 목록, 고정, 알림, 스크롤)
src/client/rooms.tsx     방 목록, 맨 위 바 조각, 방 만들기·방 관리 창, 로고 업로드 폼
src/client/admin.tsx     전체 관리자 페이지 (대시보드 / 계정 / 방)
src/client/composer.tsx  입력창 (멘션 자동완성, 사진 첨부)
src/client/search.tsx    대화 검색 창, 메시지 고치기 창
src/client/auth.tsx      로그인 화면, 가입 창, Field 컴포넌트
src/client/account.tsx   내 아이디 메뉴(알림 설정, 비밀번호 변경, 로그아웃), BarButton
src/client/ui.tsx        Modal(<dialog>), 토스트, 확인창, 아이콘, Segmented, useMediaQuery
src/client/notify.ts     탭 제목 안 읽은 수, 브라우저 알림, 소리
src/client/image.ts      사진 줄이기·업로드
src/client/api.ts        fetch 래퍼 (offline 구분)
public/styles.css        전체 스타일 (맨 위에 디자인 변수)
public/sw.js             서비스 워커 (알림 클릭, PWA)
test/*.test.ts           auth / chat / rooms 테스트, helpers.ts에 가짜 IP·쿠키·소켓 도우미
```

## 6. 개발 방법

```
npm install
npm run dev        # http://localhost:8787, --ip 0.0.0.0이라 같은 네트워크 기기도 접속 가능
npm run dev:test   # 테스트용 서버 127.0.0.1:8788, 데이터는 .wrangler/test-state (본 데이터와 분리)
npm run check      # 커밋 전에 반드시
```

- 비밀 값: `.dev.vars`의 `SIGNUP_CODE` (git에 안 올라감, `.dev.vars.example` 참고). **가입 코드 값은 화면·로그·문서에 절대 출력하지 말 것.**
- 전체 관리자 아이디: `wrangler.json`의 `vars.ADMIN_USERS` (기본 `admin`).
- 로컬 계정(admin, test_staff1~4)의 비밀번호는 사용자에게 물어볼 것. 문서에 적지 않음.
- 브라우저로 확인할 때 **테스트 서버는 `127.0.0.1:8788`로 열 것**. 쿠키는 포트를 구분하지 않아서 `localhost:8788`로 로그인하면 `localhost:8787`의 관리자 로그인 쿠키를 덮어씁니다.
- 클라이언트 코드를 고치면 wrangler dev가 다시 빌드합니다. 브라우저 캐시 때문에 안 바뀌어 보이면 강력 새로 고침.

## 7. 작업 규칙 (사용자와 정한 것)

- 화면 문구·주석·커밋 메시지는 **한국어**, 쉬운 말로.
- 입력을 받는 것은 **모달**로. UI 라이브러리는 쓰지 않음.
- 맨 위 흰 바는 로그인 뒤 모든 화면에 있고 로그인 화면에는 없음. 방 이름·로고는 방 안에서만 보임. 로그인 화면에도 특정 방의 로고·이름은 넣지 않음.
- 커밋 전 `npm run check` 통과. git 설정(user.name/email)은 바꾸지 말고 커밋할 때마다 `-c`로 넘김(값은 사용자에게 확인).
- 배포·GitHub push 같은 외부로 나가는 작업은 **사용자 확인 후에만**. 배포 전에 wrangler에 로그인된 Cloudflare 계정이 맞는지 사용자에게 확인.
- 배포 서버의 가입 코드는 "로컬과 같게" 하기로 정함(사용자 선택).

## 8. 진행 이력

| 커밋 | 내용 |
| --- | --- |
| 초기 ~ 0edb169 | 템플릿 기반 채팅, 로그인·가입 코드, 관리자, 비밀번호 변경, 이전 대화, 알림·멘션, 사진(R2), 메시지 수정·검색, PWA, 자동 테스트 |
| d93b757 | README 정리 |
| 5d45f5a | 여러 채팅방, 방마다 맨 위 바, 메모 기능 삭제, 덜 둥근 모서리 |
| 271ac79 | 방 목록을 줄 목록으로, 방 관리 / 전체 관리자 페이지 분리 |
| 6baed4c | 관리자 대시보드, 방 관리 창(모달), 오른쪽 "추가 기능" 빈자리, 스크롤 흔들림 수정 |
| e5cdccd, 963d89c | 로그인 화면 깨짐 수정, 로그인 화면에서 로고·방 이름 빼기 |
| b714c75 | 전체 점검에서 찾은 버그 20여 개 수정 (로그인 잠금, 401만 로그아웃, 방 삭제 감지 등) |
| 70e7695 | HANDOFF.md, 전체 코드 주석 (코드는 그대로: 주석을 뺀 minify 결과가 같은지 파일마다 확인) |
| (다음) | 다시 연결된 뒤 "이전 메시지 불러오는 중"에 멈추던 문제, GitHub 공개 저장소에 push |

## 9. 남은 일 · 결정 대기

**사용자 결정이 필요한 것**
1. ~~배포 방식~~ → **Worker 하나로 결정**. 프론트를 Pages로 나누면 주소가 달라져 SameSite=Strict 쿠키로 하는 로그인·WebSocket·사진 인증이 깨지고, 배포가 두 번이 되며 얻는 것이 없어서.
2. ~~GitHub 저장소~~ → 공개 저장소로 결정.
3. **고정 권한**: 지금은 누구나 고정·해제. 방 관리자·전체 관리자만으로 바꿀지.
4. 오른쪽 "추가 기능" 자리(`room.tsx`의 `slot-placeholder`)에 들어갈 기능. 사용자가 나중에 정한다고 함.

**알려진 문제 (고치지 않음)**
- 같은 사진 키를 여러 메시지·로고에 쓰면 하나를 지울 때 사진이 같이 사라짐. 보내지 않은 업로드도 정리되지 않음 (`chat.ts` 사진 확인, `index.ts` 로고 확인). 참조 수를 세거나 "한 번만 쓰기" 표시가 필요.
- 아주 오래된 고정 메시지로 이동할 때 그 사이 메시지가 2000개를 넘으면 최근 일부가 빠질 수 있음 (`chat.ts` `sendHistory`의 LIMIT 2000).
- 화면 폭 약 1000px에서 관리자 표의 버튼이 잘릴 수 있다는 의견(확인 안 함).
- 사진을 첨부했다가 빼거나 바꾸면, 보내지 않은 사진이 저장소에 계속 남음 (`composer.tsx`). 주기적으로 정리하는 알람이 필요.
- 다른 사이트 요청 막기가 `Content-Type`에 `application/json`이 **포함**됐는지로만 봄 (`index.ts` handleApi). SameSite=Strict 쿠키가 있어 실제로는 막히지만 `startsWith`가 더 엄격.
- 채팅 소켓에 JSON `null`을 보내면 `msg.type`에서 오류가 남 (`chat.ts` onMessage). 연결만 그 메시지를 무시하면 됨.
- `ADMIN_USERS`에 적은 아이디를 아무도 가입하지 않았으면 가입 코드를 아는 사람이 먼저 가입해 관리자가 될 수 있음 → 배포 직후 바로 `admin` 가입.
- 오프라인에서 로그아웃하면 화면만 로그아웃되고 서버 세션은 남음 (`account.tsx`).
- 검색어 강조가 소문자로 바꿀 때 길이가 바뀌는 글자(예: "İ")에서 어긋날 수 있음 (`search.tsx` Highlight). GIF 첨부 때 ImageBitmap을 닫지 않음 (`image.ts`).

**개선 후보**
- 메시지 안의 링크 누르기, "새 메시지 N개 ↓" 버튼, "여기까지 읽음" 구분선
- 알림을 누르면 그 방으로 열기 (`public/sw.js`)
- 방 만들기·사진·메시지 속도 제한 (지금은 한 명이 방 100개를 다 만들 수 있음), 안 쓰는 업로드 정리
- 방 이름 글자 수 표시, 긴 방 이름에 마우스를 올리면 전체 이름
- 브라우저 뒤로 가기로 열린 창 닫기, 휴대폰에서 접속자 이름 보기
- 빈 방 안내 문구

## 9-1. 사진 저장소: KV(임시) ↔ R2

배포할 계정에 R2가 꺼져 있어서(대시보드에서 약관 동의 필요, code 10042) 사용자 요청으로 **임시로 KV**를 씁니다.
- 한도: 값 25MiB(사진은 5MB까지라 충분), 무료 플랜 **쓰기·삭제 하루 1,000번**, 읽기 하루 100,000번. 사진이 많은 날엔 부족할 수 있음
- 지운 사진은 다른 지역 캐시에 최대 60초쯤 남을 수 있음. 새로 올린 사진은 바로 읽힘
- R2로 돌아가는 법: 대시보드에서 R2 켜기 → `npx wrangler r2 bucket create durable-chat-images` →
  `wrangler.json`의 `kv_namespaces`를 `"r2_buckets": [{ "binding": "IMAGES", "bucket_name": "durable-chat-images" }]`로 →
  `src/server/images.ts` 네 함수를 R2 API로(put에 httpMetadata/customMetadata, get, head, delete(배열)) → `npm run cf-typegen` → 테스트의 `env.IMAGES.get(...)`을 `head(...)`로.
  KV에 있던 사진은 옮겨지지 않으니 필요하면 옮기는 스크립트를 따로 만들 것

## 10. 배포할 때 (요약)

1. Cloudflare 계정 확인 → `npx wrangler whoami` (지금 로그인된 계정은 사용자가 배포하라고 확인한 계정)
2. 사진 저장소: KV 네임스페이스 `durable-chat-images`는 이미 만들어 `wrangler.json`의 `kv_namespaces`에 id를 넣어 둠 (새 계정이면 `npx wrangler kv namespace create durable-chat-images` 후 id 교체)
3. (생략)
4. `npm run check` → `npm run deploy`
5. `npx wrangler secret put SIGNUP_CODE` (로컬과 같은 값, `.dev.vars`에서 읽어 넘기고 값을 출력하지 말 것). 넣기 전에는 가입이 막혀 있음
6. 배포 주소에서 **가장 먼저 `admin`으로 가입** (다른 사람이 먼저 가입하면 그 사람이 관리자가 됨)
7. 로컬 데이터(계정·메시지)는 옮겨지지 않음
