import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// 테스트는 실제 Workers 런타임(로컬 Miniflare)에서 돈다. 저장소는 테스트 파일마다 새로 시작한다.
// - wrangler.json의 Durable Object(Auth, Chat)·R2(IMAGES) 설정을 그대로 읽어 같은 구성으로 띄운다.
// - 비밀 값(SIGNUP_CODE, ADMIN_USERS)은 여기서 테스트용으로 넣는다. test/helpers.ts의 SIGNUP_CODE와 맞춰야 한다.
// - 실행: npm test (vitest). 테스트 파일은 test/*.test.ts, 공통 도우미는 test/helpers.ts.
export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: "./wrangler.json" },
			miniflare: {
				// 테스트용 값 (실제 가입 코드와 무관)
				bindings: { SIGNUP_CODE: "test-signup-code", ADMIN_USERS: "admin" },
			},
		}),
	],
	test: {
		include: ["test/**/*.test.ts"],
		// 메시지를 100개 넘게 보내거나 세션 만료를 기다리는 테스트가 있어 넉넉히
		testTimeout: 20_000,
	},
});
