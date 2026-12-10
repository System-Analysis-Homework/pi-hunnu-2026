import { type Static, Type } from "typebox";
import type { ToolDefinition } from "../extensions/types.ts";
import { todoRenderers } from "./renderers/todo.ts";
import { type TypeBoxAgentTool, wrapToolDefinition } from "./tool-definition-wrapper.ts";

const todoItemStatusSchema = Type.Union(
	[Type.Literal("pending"), Type.Literal("in_progress"), Type.Literal("completed")],
	{
		description: "Current status of the item.",
	},
);

const todoItemSchema = Type.Object({
	text: Type.String({ minLength: 1, description: "What needs to be done." }),
	status: todoItemStatusSchema,
});

const todoSchema = Type.Object({
	action: Type.Union([Type.Literal("create"), Type.Literal("update")], {
		description: "Create a new checklist or replace an existing one with the updated list.",
	}),
	items: Type.Array(todoItemSchema, {
		minItems: 1,
		maxItems: 50,
		description: "The full checklist, in order. Every call must include all items.",
	}),
});

export const todoToolSystemPromptContribution = {
	snippet: "Track multi-step work with a visible checklist",
	guidelines: [
		"Use todo when a task needs several distinct steps: create the checklist before starting and update it as steps finish.",
		"Do not create a todo list for single-step or conversational requests.",
		"Send the full current list on every call, and mark an item completed only after its result actually exists.",
	],
} as const;

export type TodoItemStatus = Static<typeof todoItemStatusSchema>;
export type TodoToolInput = Static<typeof todoSchema>;

export interface TodoToolItem {
	text: string;
	status: TodoItemStatus;
}

export interface TodoToolDetails {
	action: TodoToolInput["action"];
	items: TodoToolItem[];
}

function formatChecklist(items: TodoToolItem[]): string {
	return items
		.map((item) => {
			const box = item.status === "completed" ? "[x]" : item.status === "in_progress" ? "[~]" : "[ ]";
			return `- ${box} ${item.text}`;
		})
		.join("\n");
}

export function createTodoToolDefinition(cwd: string): ToolDefinition<typeof todoSchema, TodoToolDetails> {
	void cwd;
	return {
		name: "todo",
		label: "todo",
		description:
			"Maintain a checklist for a multi-step task. Call with action create before starting and action update after each step, always sending the full list. Use it only when the work has several distinct steps.",
		promptSnippet: todoToolSystemPromptContribution.snippet,
		promptGuidelines: [...todoToolSystemPromptContribution.guidelines],
		parameters: todoSchema,
		async execute(_toolCallId, input) {
			const items: TodoToolItem[] = input.items.map((item) => ({ text: item.text, status: item.status }));
			const completed = items.filter((item) => item.status === "completed").length;
			return {
				content: [
					{
						type: "text",
						text: `Todo list (${completed}/${items.length} completed):\n${formatChecklist(items)}`,
					},
				],
				details: { action: input.action, items },
			};
		},
		...todoRenderers,
	};
}

export function createTodoTool(cwd: string): TypeBoxAgentTool<typeof todoSchema> {
	return wrapToolDefinition(createTodoToolDefinition(cwd));
}
