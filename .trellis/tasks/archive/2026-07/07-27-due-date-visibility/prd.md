# Improve Due Date Visibility

> UX proposal approved by the user on 2026-07-27 and promoted to implementation scope on 2026-07-27.

## Goal

Make task due dates easier to notice and understand at a glance without letting date metadata overpower the task title or making every task look urgent.

## What I already know

* The current due-date presentation is not visually prominent enough.
* The user specifically suggested that an icon-based treatment may improve recognition.
* The approved direction is ready for product-code implementation.
* The current task row already shows a 13px `CalendarDays` icon followed by `截止 YYYY-MM-DD`, but it shares the same 12px muted metadata styling as completion, recurrence, and reminder information.
* Only overdue, incomplete tasks receive stronger styling today: dark red text and bold weight.
* Existing task rows are intentionally compact, so an always-prominent treatment on every date would add substantial visual noise.

## Assumptions (temporary)

* The strongest visual emphasis should be reserved for dates that require attention, such as overdue or due soon.
* Tasks without a due date should remain visually quiet.

## Open Questions

* None for the current UX proposal.

## Requirements (evolving)

* Improve due-date scannability in the existing task interface.
* Consider icon, color, typography, spacing, and state-dependent emphasis as a single visual system.
* Preserve task-title hierarchy and avoid excessive visual noise.
* Move the due date out of the generic metadata cluster and render it on a dedicated line beneath the task title.
* Add a slim task-edge urgency marker for selected imminent/overdue states.
* Keep ordinary future dates visually quieter than urgent dates.
* Start the amber urgency edge marker when an incomplete task has three calendar days or fewer remaining.
* Show countdown wording only inside the same three-day urgency window; more distant dates use a quiet absolute-date label.
* Use explicit wording alongside color so imminent, today, and overdue states remain understandable without color perception.

## Acceptance Criteria (evolving)

* [x] A task with a due date can be identified quickly while scanning the list.
* [x] Overdue and imminent dates are distinguishable without reading every date value.
* [x] Normal future dates do not compete with the task title for attention.
* [x] The design remains understandable without relying on color alone.
* [x] Due-date information is visually separated from recurrence, reminder, creation, and completion metadata.
* [x] The edge marker does not conflict with priority, search focus, reminder targeting, or completion styling.
* [x] A due date more than three days away shows a dedicated neutral line with its absolute date and no edge marker.
* [x] An incomplete task due in one to three calendar days shows countdown wording and an amber edge marker.
* [x] An incomplete task due today shows `今天截止` and a stronger orange edge marker.
* [x] An overdue incomplete task shows `已逾期 N 天` and a red edge marker.
* [x] A completed task never retains imminent/overdue edge emphasis and renders due information in a muted completed state.

## Definition of Done (team quality bar)

* Tests added/updated if implementation follows.
* Lint / typecheck / CI green if implementation follows.
* UX states and edge cases documented.
* Rollout/rollback considered if implementation is risky.

## Out of Scope (explicit)

* Redesigning the entire task-row layout.
* Changing reminder or notification behavior.

## Technical Notes

* Current due-date rendering: `src/renderer/src/App.tsx`, task metadata row near line 3097.
* Current metadata and overdue styling: `src/renderer/src/styles.css`, task metadata styles near line 1539.
* The existing visual language uses Lucide icons and already provides neutral, accent, amber, and red soft-background tokens suitable for a small status chip.

## Research Notes

### What similar tools do

* Todoist, TickTick, Microsoft To Do, Asana, and Linear treat due dates as task metadata and provide date-oriented views such as Today or Upcoming.
* Across task-management patterns, overdue is a distinct semantic state rather than merely another date value.
* A robust compact-list pattern distinguishes at least: ordinary future, today/due soon, overdue, and completed. Text/icon semantics should accompany color so the state does not depend on color perception alone.

### Constraints from this project

* The metadata row already contains due date, completion date, recurrence, and reminder indicators and can wrap.
* Priority already owns strong red, amber, and blue visual tokens; due-date styling must not be confused with task priority.
* Whole-card borders or glows already communicate search focus and reminder targeting, so reusing them for every due date would create competing signals.

### Feasible approaches here

**Approach A: State-aware compact chip (Recommended)**

* Keep the calendar icon, but place the due date in a small, soft-background chip.
* Ordinary future: neutral chip; due today/soon: amber chip with relative wording; overdue: red chip with relative wording; completed: muted chip.
* Pros: immediately scannable, understandable without color alone, contained within the existing metadata row.
* Cons: slightly increases row height/visual density, especially on narrow screens.

**Approach B: Stronger inline metadata**

* Keep the current inline layout, increase icon/text contrast, and apply amber/red only to today/soon and overdue states.
* Pros: smallest layout change and lowest visual noise.
* Cons: improvement may feel too subtle compared with the user's request.

**Approach C: Card-level urgency marker**

* Add a slim colored edge or tinted card background for due today/overdue tasks while keeping the inline date.
* Pros: easiest to spot during fast scanning.
* Cons: may conflict with priority, search, and reminder emphasis; likely too strong as the default treatment.

**Approach D: Hybrid countdown chip**

* Use relative wording as the primary signal near the deadline: `剩 3 天`, `明天截止`, `今天截止`, and `逾期 2 天`.
* Keep the absolute date available in the chip or its tooltip/detail text so users do not have to calculate the calendar date.
* Keep distant dates neutral and switch to countdown emphasis only inside a defined window, avoiding permanent urgency on long-running tasks.
* Pros: communicates urgency directly and is faster to act on than a raw `YYYY-MM-DD` value.
* Cons: the text changes daily, requires a clear day-boundary rule, and can make distant tasks feel artificially urgent if shown everywhere.

### Additional divergent concepts

1. **Relative-date text only**: replace the raw date with `今天`, `明天`, `本周五`, or `逾期 2 天`; expose the exact date as secondary text or tooltip.
2. **Dual date/countdown text**: show `剩 3 天 · 7/31`, preserving both urgency and calendar certainty without necessarily using a chip.
3. **D-day badge**: use a very compact `D-3`, `D-0`, `D+2` badge; highly scannable but less immediately understandable in Chinese than natural-language labels.
4. **Calendar-page tile**: render the month/day inside a small calendar-shaped tile, making the date itself the icon rather than placing a generic icon before text.
5. **Dedicated due-date line**: move the due date out of the generic metadata row and give it a stable second line beneath the title.
6. **Fixed right-aligned date column**: align all due dates vertically at the right edge for fast list scanning; best on desktop, more difficult on narrow layouts.
7. **Urgency edge marker**: add a 2–3px colored line at the edge of tasks due today or overdue, keeping ordinary dates unchanged.
8. **Urgent-card tint**: apply a soft amber/red card background only to today/overdue tasks; very noticeable but can compete with priority and search states.
9. **Corner flag or ribbon**: place a compact `今天` / `逾期` marker at the card corner; visually distinctive but more decorative and layout-heavy.
10. **Deadline grouping**: organize tasks into `已逾期`, `今天`, `未来 7 天`, and `以后` sections instead of relying solely on row-level styling.
11. **Global due summary**: add an overview such as `今天 3 · 即将到期 5 · 逾期 2` with click-to-filter behavior, preserving quieter task rows.
12. **One-time urgency motion**: briefly pulse the date when the screen opens or a task crosses into today/overdue; strong attention but must respect reduced-motion settings and avoid continuous animation.

### Expansion considerations

* Future evolution: row styling may later connect to date filters, reminders, or an Upcoming view; the due-state calculation should be reusable rather than embedded only in presentation.
* Related scenarios: desktop and narrow layouts, completed tasks, recurring tasks, and reminder indicators must preserve a consistent hierarchy.
* Edge cases: local-midnight rollover, timezone semantics, overdue wording, long countdown values, and year-crossing dates must have explicit rules before implementation.

## Decision (ADR-lite, approved)

**Context**: The current due date is visually buried in a shared metadata row. The user prefers a solution that improves both information hierarchy and scan-level urgency without turning every date into a prominent badge.

**Decision**: Proceed with a combination of concept 5 (dedicated due-date line) and concept 7 (slim urgency edge marker) as the leading direction.

**Consequences**: Task rows with due dates may become slightly taller, but the due date gains a stable location and can use natural-language/countdown wording. The edge marker should be limited to meaningful urgency states to avoid a striped, noisy list and must coexist with existing priority/search/reminder visuals.

**Threshold decision**: Incomplete tasks enter the imminent state at three calendar days remaining. The edge marker is amber for 1–3 days remaining, becomes a stronger orange treatment on the due date, and becomes red after the date has passed. Tasks more than three days away, tasks without a due date, and completed tasks do not receive an urgency edge marker.

**Countdown decision**: Countdown wording follows the same threshold. More than three days away shows `截止 8月8日`; three days away shows `剩 3 天 · 7月30日`; tomorrow shows `明天截止 · 7月28日`; today shows `今天截止 · 7月27日`; overdue shows `已逾期 3 天 · 7月24日`.

**Approval**: The user confirmed this combined presentation and state model as the desired UX direction and subsequently requested implementation.

## Technical Approach

* Derive a reusable due-date presentation state from the local calendar date: none, future, imminent, today, overdue, or completed.
* Render due-date information in a dedicated line directly below the title instead of inside the generic metadata cluster.
* Render a slim task-edge marker only for imminent, today, and overdue incomplete states.
* Keep recurrence, reminder, creation, and completion details in the lower metadata row.
* Recompute relative wording at local-day boundaries and ensure narrow layouts wrap without hiding the due state.
