# 강의 스태프 채팅 (Durable Objects)

Cloudflare `durable-chat-template`을 바탕으로 만든 스태프 전용 채팅방입니다.
화면은 UI 라이브러리 없이 React와 CSS로 만들었습니다(`src/client/ui.tsx`, `public/styles.css`). 보라색 오로라 배경, 남색 포인트(`#41539b`), 크게 둥근 카드, [SUIT](https://sunn.us/suit/) 글꼴을 씁니다. 포인트 색은 `public/styles.css` 맨 위의 `--primary` 변수 하나로 바꿀 수 있습니다.

- 첫 화면: 로그인. "계정 만들기"에서 아이디 + 비밀번호(4자 이상) + **가입 코드**로 바로 가입하고 입장
- 로그인하면 채팅방 하나(`main`)로 바로 입장
- 접속자 목록, 입장/퇴장 알림, 최근 메시지 100개 저장, 로그아웃
- 화면 구성: 왼쪽 **고정된 메시지** | 가운데 채팅 | 오른쪽 **메모** (좁은 화면에서는 양쪽 패널을 버튼으로 열어 모달로 표시)
- 메시지 삭제: 본인 메시지만(관리자는 모두), 확인 모달 후 모든 사람에게서 삭제. 터치 화면에서는 말풍선을 누르면 고정/삭제 모달
- 메시지 고정: 누구나 고정/해제, 고정 목록을 누르면 해당 메시지로 이동
- 메모: 문제 / 해결 방법 / 상태(미해결·해결됨)를 모달로 작성·수정, 모두에게 실시간 공유. 삭제는 작성자만(관리자는 모두)

## 구조

| Durable Object | 인스턴스 | 하는 일 |
| --- | --- | --- |
| `Chat` | `main` 1개 | WebSocket 연결, 메시지·고정·메모 저장(SQLite), 접속자 목록 |
| `Auth` | `main` 1개 | 계정(PBKDF2 해시 비밀번호), 로그인 세션(7일) |

- `/api/signup`, `/api/login`, `/api/logout`, `/api/me`: Worker가 처리하고 `Auth`를 RPC로 호출
- 세션은 HttpOnly 쿠키. 채팅 WebSocket(`/parties/chat/main`)은 Worker가 쿠키를 확인한 뒤에만 연결되고,
  보낸 사람 이름은 서버가 정합니다.

## 관리자

`wrangler.json`의 `vars.ADMIN_USERS`에 적힌 아이디(쉼표로 여러 명)는 모든 메시지와 메모를 삭제할 수 있습니다. 기본값은 `admin`.
배포했을 때는 다른 사람이 먼저 `admin`으로 가입하지 않도록 관리자 계정부터 만드세요.

## 가입 코드

가입하려면 운영자가 정한 가입 코드가 필요합니다. 코드가 설정되지 않으면 가입이 막힙니다.

- 로컬: `.dev.vars` 파일의 `SIGNUP_CODE` (`.dev.vars.example` 참고, git에 올라가지 않음)
- 배포: `npx wrangler secret put SIGNUP_CODE`

코드를 바꿔도 이미 가입한 계정은 그대로 로그인됩니다.

## 실행

```
npm install
npm run dev      # http://localhost:8787 (같은 네트워크의 다른 기기는 http://<이 PC의 IP>:8787)
npm run deploy   # Cloudflare에 배포 (wrangler login 필요)
```
