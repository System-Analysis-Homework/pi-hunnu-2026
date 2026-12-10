/** Interactive wizard logic for registering a custom OpenAI/Anthropic-compatible provider. */

import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { AuthStorage } from "./auth-storage.ts";
import { getAuthPath, getModelsPath } from "../config.ts";
import { stripJsonComments } from "../utils/json.ts";
import { normalizePath } from "../utils/paths.ts";
import { stripBom } from "../utils/text.ts";
import type { ModelsJsonProvider } from "./model-config.ts";

export type CustomApiFormat = "openai-completions" | "anthropic-messages";

export interface CustomProviderInput {
	format: CustomApiFormat;
	baseUrl: string;
	apiKey: string;
	modelId: string;
	contextWindow: number;
	reasoning: boolean;
}

export type ValidationResult =
	| { ok: true; value: CustomProviderInput }
	| { ok: false; field: "baseUrl" | "apiKey" | "modelId" | "contextWindow"; message: string };

export type ConnectivityResult =
	| { ok: true }
	| { ok: false; reason: "timeout" | "unauthorized" | "unreachable" | "http_error"; detail: string };

export type SaveResult =
	| { ok: true }
	| { ok: false; conflict: true }
	| { ok: false; error: string };

const DEFAULT_CONTEXT_WINDOW = 128000;
const CONNECTIVITY_TIMEOUT_MS = 10_000;

/** Normalize base URL by format: openai keeps /v1, anthropic strips it. */
export function normalizeBaseUrl(raw: string, format: CustomApiFormat): string {
	let url = raw.trim().replace(/\/+$/, "");
	if (format === "openai-completions") {
		if (!url.endsWith("/v1")) url = `${url}/v1`;
	} else {
		if (url.endsWith("/v1")) url = url.slice(0, -3);
	}
	return url;
}

/** Parse context window: 0 becomes default, non-positive or non-numeric fails. */
export function parseContextWindow(raw: string): { ok: true; value: number } | { ok: false; message: string } {
	const trimmed = raw.trim();
	if (trimmed === "") return { ok: false, message: "上下文窗口不能为空" };
	const num = Number(trimmed);
	if (!Number.isInteger(num)) return { ok: false, message: "上下文窗口必须是整数" };
	if (num < 0) return { ok: false, message: "上下文窗口必须是非负整数" };
	if (num === 0) return { ok: true, value: DEFAULT_CONTEXT_WINDOW };
	return { ok: true, value: num };
}

/** Validate raw wizard input and return normalized CustomProviderInput or field error. */
export function validateCustomProviderInput(raw: {
	format: CustomApiFormat;
	baseUrl: string;
	apiKey: string;
	modelId: string;
	contextWindow: string;
	reasoning: boolean;
}): ValidationResult {
	const baseUrl = raw.baseUrl.trim();
	if (baseUrl === "") return { ok: false, field: "baseUrl", message: "Base URL 不能为空" };

	const apiKey = raw.apiKey.trim();
	if (apiKey === "") return { ok: false, field: "apiKey", message: "API key 不能为空" };

	const modelId = raw.modelId.trim();
	if (modelId === "") return { ok: false, field: "modelId", message: "模型 ID 不能为空" };

	const contextWindow = parseContextWindow(raw.contextWindow);
	if (!contextWindow.ok) return { ok: false, field: "contextWindow", message: contextWindow.message };

	return {
		ok: true,
		value: {
			format: raw.format,
			baseUrl: normalizeBaseUrl(baseUrl, raw.format),
			apiKey,
			modelId,
			contextWindow: contextWindow.value,
			reasoning: raw.reasoning,
		},
	};
}

/** Check connectivity to the provider endpoint. Returns ok or failure reason. */
export async function checkConnectivity(input: CustomProviderInput, signal?: AbortSignal): Promise<ConnectivityResult> {
	const timeoutSignal = AbortSignal.timeout(CONNECTIVITY_TIMEOUT_MS);
	const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

	const url =
		input.format === "openai-completions"
			? `${input.baseUrl}/models`
			: `${input.baseUrl}/v1/messages`;

	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		...(input.format === "openai-completions"
			? { Authorization: `Bearer ${input.apiKey}` }
			: { "x-api-key": input.apiKey, "anthropic-version": "2023-06-01" }),
	};

	const body =
		input.format === "openai-completions"
			? undefined
			: JSON.stringify({
					model: input.modelId,
					max_tokens: 1,
					messages: [{ role: "user", content: "hi" }],
				});

	try {
		const response = await fetch(url, {
			method: input.format === "openai-completions" ? "GET" : "POST",
			headers,
			body,
			signal: combinedSignal,
		});

		if (response.status === 401 || response.status === 403) {
			return { ok: false, reason: "unauthorized", detail: `HTTP ${response.status}: 鉴权失败` };
		}
		if (!response.ok) {
			return { ok: false, reason: "http_error", detail: `HTTP ${response.status}: ${response.statusText}` };
		}
		return { ok: true };
	} catch (error) {
		if (error instanceof Error && error.name === "TimeoutError") {
			return { ok: false, reason: "timeout", detail: "连接超时（10 秒）" };
		}
		if (error instanceof Error && error.name === "AbortError") {
			return { ok: false, reason: "timeout", detail: "请求被取消" };
		}
		return { ok: false, reason: "unreachable", detail: error instanceof Error ? error.message : String(error) };
	}
}

/** Build the provider config object for models.json. */
export function buildProviderConfig(input: CustomProviderInput): ModelsJsonProvider {
	return {
		name: `Custom (${input.modelId})`,
		baseUrl: input.baseUrl,
		api: input.format,
		models: [
			{
				id: input.modelId,
				reasoning: input.reasoning,
				contextWindow: input.contextWindow,
			},
		],
	};
}

/** Detect conflict: provider already exists with same model ID. */
export function detectConflict(existing: ModelsJsonProvider | undefined, modelId: string): boolean {
	if (!existing?.models) return false;
	return existing.models.some((model) => model.id === modelId);
}

/** Save custom provider to models.json and auth.json. Auth is written first; models.json only on auth success. */
export async function saveCustomProvider(
	input: CustomProviderInput,
	options: { overwrite: boolean },
): Promise<SaveResult> {
	const providerId = `custom-${input.modelId}`;
	const modelsPath = getModelsPath();
	const normalizedModelsPath = normalizePath(modelsPath);

	let existingConfig: Record<string, unknown> = {};
	try {
		const content = await readFile(normalizedModelsPath, "utf-8");
		const parsed = JSON.parse(stripJsonComments(stripBom(content)));
		if (typeof parsed === "object" && parsed !== null) existingConfig = parsed as Record<string, unknown>;
	} catch {
		// File doesn't exist or is invalid; start fresh.
	}

	const providers = (existingConfig.providers ?? {}) as Record<string, ModelsJsonProvider>;
	const existingProvider = providers[providerId];

	if (detectConflict(existingProvider, input.modelId) && !options.overwrite) {
		return { ok: false, conflict: true };
	}

	const providerConfig = buildProviderConfig(input);

	// Write auth first (credential store), then models.json only if auth succeeds.
	try {
		const authStorage = AuthStorage.create(getAuthPath());
		await authStorage.modify(providerId, async () => ({ type: "api_key" as const, key: input.apiKey }));
	} catch (error) {
		return { ok: false, error: `写入 auth.json 失败: ${error instanceof Error ? error.message : String(error)}` };
	}

	// Merge and write models.json atomically.
	const updatedConfig = {
		...existingConfig,
		providers: {
			...providers,
			[providerId]: providerConfig,
		},
	};

	try {
		const dir = dirname(normalizedModelsPath);
		await mkdir(dir, { recursive: true });
		const tempPath = `${normalizedModelsPath}.tmp`;
		await writeFile(tempPath, JSON.stringify(updatedConfig, null, 2), "utf-8");
		await rename(tempPath, normalizedModelsPath);
	} catch (error) {
		return { ok: false, error: `写入 models.json 失败: ${error instanceof Error ? error.message : String(error)}` };
	}

	return { ok: true };
}