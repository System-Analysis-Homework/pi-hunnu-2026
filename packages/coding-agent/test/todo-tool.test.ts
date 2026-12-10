import { beforeAll, describe, expect, it } from "vitest";
import { todoRenderers } from "../src/core/tools/renderers/todo.ts";
import { createTodoTool, createTodoToolDefinition, type TodoToolItem } from "../src/core/tools/todo.ts";
import { initTheme, theme } from "../src/modes/interactive/theme/theme.ts";
import { stripAnsi } from "../src/utils/ansi.ts";

const items: TodoToolItem[] = [
	{ text: "create a.txt", status: "pending" },
	{ text: "create b.txt", status: "in_progress" },
	{ text: "write numbers", status: "completed" },
];

function render(component: { render(width: number): string[] }): string {
	return stripAnsi(component.render(120).join("\n"));
}

describe("todo tool", () => {
	beforeAll(() => {
		initTheme(undefined, false);
	});

	it("returns the full checklist with a summary", async () => {
		const definition = createTodoToolDefinition(process.cwd());
		const result = await definition.execute("todo-1", { action: "create", items }, undefined, undefined, {} as never);

		expect(result.details).toEqual({ action: "create", items });
		const text = result.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
		expect(text).toContain("Todo list (1/3 completed):");
		expect(text).toContain("- [ ] create a.txt");
		expect(text).toContain("- [~] create b.txt");
		expect(text).toContain("- [x] write numbers");
	});

	it("replaces the list on update", async () => {
		const definition = createTodoToolDefinition(process.cwd());
		const updated: TodoToolItem[] = items.map((item) => ({ ...item, status: "completed" }));
		const result = await definition.execute(
			"todo-2",
			{ action: "update", items: updated },
			undefined,
			undefined,
			{} as never,
		);

		expect(result.details?.action).toBe("update");
		expect(result.details?.items.every((item) => item.status === "completed")).toBe(true);
		const text = result.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
		expect(text).toContain("Todo list (3/3 completed):");
	});

	it("wraps into an agent tool with the same name", () => {
		const tool = createTodoTool(process.cwd());
		expect(tool.name).toBe("todo");
	});

	it("renders checkboxes for every status", async () => {
		const definition = createTodoToolDefinition(process.cwd());
		const result = await definition.execute("todo-3", { action: "create", items }, undefined, undefined, {} as never);

		const component = todoRenderers.renderResult!(result, { expanded: false, isPartial: false }, theme, {
			isError: false,
		} as never);
		const output = render(component);
		expect(output).toContain("[x] write numbers");
		expect(output).toContain("[~] create b.txt");
		expect(output).toContain("[ ] create a.txt");
	});

	it("renders the call summary while arguments stream", () => {
		const component = todoRenderers.renderCall!({ action: "update", items }, theme, {
			lastComponent: undefined,
		} as never);
		expect(render(component)).toContain("update 1/3");
	});
});
