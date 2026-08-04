import { describe, expect, it } from "vitest";
import type { TodoItem } from "../../shared/todoTypes";
import {
  areAllSubtaskGroupsCollapsed,
  createDefaultSubtaskViewPreferences,
  filterTodosByExpandedSubtaskGroups,
  isSubtaskGroupExpanded,
  readSubtaskViewPreferences,
  setAllSubtaskGroupsCollapsed,
  setSubtaskGroupExpanded,
  subtaskViewPreferencesStorageKey,
  toggleSubtaskGroup,
  writeSubtaskViewPreferences
} from "./subtaskViewPreferences";

describe("subtask view preferences", () => {
  it("collapses a list globally and expands only the selected parent", () => {
    const defaults = createDefaultSubtaskViewPreferences();
    expect(isSubtaskGroupExpanded(defaults, "list-a", "parent-a")).toBe(true);

    const collapsed = setAllSubtaskGroupsCollapsed(defaults, "list-a", true);
    expect(areAllSubtaskGroupsCollapsed(collapsed, "list-a")).toBe(true);
    expect(isSubtaskGroupExpanded(collapsed, "list-a", "parent-a")).toBe(false);

    const selected = toggleSubtaskGroup(collapsed, "list-a", "parent-a");
    expect(isSubtaskGroupExpanded(selected, "list-a", "parent-a")).toBe(true);
    expect(isSubtaskGroupExpanded(selected, "list-a", "parent-b")).toBe(false);
    expect(isSubtaskGroupExpanded(selected, "list-b", "parent-a")).toBe(true);
  });

  it("clears per-parent overrides when all groups are expanded", () => {
    const collapsed = setAllSubtaskGroupsCollapsed(
      createDefaultSubtaskViewPreferences(),
      "list-a",
      true
    );
    const selected = setSubtaskGroupExpanded(collapsed, "list-a", "parent-a", true);
    const expanded = setAllSubtaskGroupsCollapsed(selected, "list-a", false);

    expect(expanded).toEqual(createDefaultSubtaskViewPreferences());
    expect(isSubtaskGroupExpanded(expanded, "list-a", "parent-a")).toBe(true);
  });

  it("collapses one parent without changing sibling groups", () => {
    const defaults = createDefaultSubtaskViewPreferences();
    const selected = setSubtaskGroupExpanded(defaults, "list-a", "parent-a", false);

    expect(isSubtaskGroupExpanded(selected, "list-a", "parent-a")).toBe(false);
    expect(isSubtaskGroupExpanded(selected, "list-a", "parent-b")).toBe(true);
    expect(toggleSubtaskGroup(selected, "list-a", "parent-a")).toEqual(defaults);
  });

  it("round-trips valid storage and falls back on malformed values", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value)
    };
    const preferences = setSubtaskGroupExpanded(
      setAllSubtaskGroupsCollapsed(createDefaultSubtaskViewPreferences(), "list-a", true),
      "list-a",
      "parent-a",
      true
    );

    expect(writeSubtaskViewPreferences(storage, preferences)).toBe(true);
    expect(readSubtaskViewPreferences(storage)).toEqual(preferences);
    values.set(subtaskViewPreferencesStorageKey, "broken");
    expect(readSubtaskViewPreferences(storage)).toEqual(createDefaultSubtaskViewPreferences());
    values.set(
      subtaskViewPreferencesStorageKey,
      JSON.stringify({ version: 1, lists: { "list-a": { collapseAll: "yes" } } })
    );
    expect(readSubtaskViewPreferences(storage)).toEqual(createDefaultSubtaskViewPreferences());
  });

  it("reports storage write failures without throwing", () => {
    expect(
      writeSubtaskViewPreferences(
        {
          getItem: () => null,
          setItem: () => {
            throw new Error("quota");
          }
        },
        createDefaultSubtaskViewPreferences()
      )
    ).toBe(false);
  });

  it("keeps roots and only descendants of expanded root groups", () => {
    const todos: TodoItem[] = [
      todo("parent-a"),
      todo("child-a", "parent-a"),
      todo("grandchild-a", "child-a"),
      todo("parent-b"),
      todo("child-b", "parent-b")
    ];

    expect(
      filterTodosByExpandedSubtaskGroups(todos, todos, new Set(["parent-a"])).map(
        (item) => item.id
      )
    ).toEqual(["parent-a", "child-a", "grandchild-a", "parent-b"]);
  });
});

function todo(id: string, parentId?: string): TodoItem {
  return {
    id,
    ...(parentId ? { parentId } : {}),
    priority: "P0",
    text: id,
    completed: false
  };
}
