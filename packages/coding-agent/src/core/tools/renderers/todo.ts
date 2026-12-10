/**
 * Presentation for the todo tool.
 *
 * Renderers live apart from the implementation so a process that only displays tool output does not
 * load the execution path or its typebox parameter schema. `todo.ts` spreads these into its
 * definition, so the tool's public shape is unchanged.
 */

import { Text } from "@earendil-works/pi-tui";
import type { Theme } from "../../../modes/interactive/theme/theme.ts";
import type { ToolDefinition } from "../../extensions/types.ts";
import type { TodoItemStatus, TodoToolInput, TodoToolItem } from "../todo.ts";

function statusBox(status: TodoItemStatus): string {
	if (status === "completed") return "[x]";
	if (status === "in_progress") return "[~]";
	return "[ ]";
}

function statusColor(status: TodoItemStatus): "success" | "warning" | "muted" {
	if (status === "completed") return "success";
	if (status === "in_progress") return "warning";
	return "muted";
}

function textColor(status: TodoItemStatus): "muted" | "text" | "toolOutput" {
	if (status === "completed") return "muted";
	if (status === "in_progress") return "text";
	return "toolOutput";
}

function formatItems(items: readonly TodoToolItem[], theme: Theme): string {
	return items
		.map((item) => {
			const box = theme.fg(statusColor(item.status), statusBox(item.status));
			return `  ${box} ${theme.fg(textColor(item.status), item.text)}`;
		})
		.join("\n");
}

function errorOutput(result: { content: Array<{ type: string; text?: string }> }, theme: Theme): string | undefined {
	const output = result.content
		.filter((part) => part.type === "text")
		.map((part) => part.text ?? "")
		.join("\n")
		.trim();
	return output ? theme.fg("error", output) : undefined;
}

export const todoRenderers: Pick<ToolDefinition<any, any>, "renderCall" | "renderResult"> = {
	renderCall(args, theme, context) {
		const component = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
		const renderArgs = args as TodoToolInput | undefined;
		const items = Array.isArray(renderArgs?.items) ? renderArgs.items : [];
		const completed = items.filter((item) => item.status === "completed").length;
		const action = renderArgs?.action ? ` ${renderArgs.action}` : "";
		const count = items.length > 0 ? ` ${completed}/${items.length}` : "";
		component.setText(`${theme.fg("toolTitle", theme.bold("todo"))}${theme.fg("muted", `${action}${count}`)}`);
		return component;
	},
	renderResult(result, _options, theme, context) {
		const component = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
		if (context.isError) {
			component.setText(errorOutput(result, theme) ?? theme.fg("error", "todo failed"));
			return component;
		}
		const details = result.details;
		const items: readonly TodoToolItem[] = Array.isArray(details?.items) ? details.items : [];
		component.setText(items.length > 0 ? formatItems(items, theme) : "");
		return component;
	},
};
