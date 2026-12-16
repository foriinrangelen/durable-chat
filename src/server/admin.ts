/** wrangler.json의 ADMIN_USERS (쉼표로 여러 명). 대소문자는 구분하지 않는다 */
export function isAdmin(env: Env, name: string | null | undefined) {
	if (!name) return false;
	return String(env.ADMIN_USERS ?? "")
		.split(",")
		.map((s) => s.trim().toLowerCase())
		.filter(Boolean)
		.includes(name.toLowerCase());
}
