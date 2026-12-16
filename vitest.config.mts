import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// 테스트는 실제 Workers 런타임(로컬 Miniflare)에서 돈다. 저장소는 테스트 파일마다 새로 시작한다.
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
		testTimeout: 20_000,
	},
});
