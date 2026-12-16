/**
 * 전체 관리자 판별.
 *
 * 관리자는 DB에 저장하지 않고 wrangler.json의 vars.ADMIN_USERS로만 정한다.
 * 그래서 관리자를 바꾸려면 설정을 고치고 다시 배포해야 한다 (화면에서 관리자를 만들 수 없음).
 * Worker(index.ts: /api/admin/* 권한, 방 수정 권한)와 Chat DO(chat.ts: 접속 정보의 admin)가 함께 쓴다.
 *
 * 주의: 이름만 보고 판단하므로, ADMIN_USERS에 적힌 아이디가 아직 가입되지 않았다면
 * 가입 코드를 아는 누구나 그 아이디로 먼저 가입해 관리자가 될 수 있다. 배포 직후 관리자 계정부터 만들 것.
 */

/**
 * wrangler.json의 ADMIN_USERS (쉼표로 여러 명). 대소문자는 구분하지 않는다.
 * @param name 확인할 아이디. 비어 있으면 false
 * @returns 전체 관리자이면 true
 */
export function isAdmin(env: Env, name: string | null | undefined) {
	if (!name) return false;
	return String(env.ADMIN_USERS ?? "")
		.split(",")
		.map((s) => s.trim().toLowerCase())
		.filter(Boolean)
		.includes(name.toLowerCase());
}
