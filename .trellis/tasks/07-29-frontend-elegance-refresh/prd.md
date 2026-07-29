# Desktop Frontend Elegance Refresh

## Goal

Improve the desktop client's visual quality and interaction polish so it feels
calmer, more elegant, and more comfortable for long-term daily use, while
preserving the existing workflows and mobile layout.

## What I Already Know

- The current desktop interface is functional and information-dense, but the
  user feels it is not yet visually refined or elegant enough.
- The application is a personal productivity tool used by one person across
  Windows and Android.
- Existing todo, recurrence, reminder, review, search, drag-and-drop, and sync
  behavior must remain intact.
- The current mobile layout should not be made more fixed or crowded.

## Assumptions (Temporary)

- The first design pass should focus on the Windows desktop experience.
- The desired direction is restrained productivity software rather than a
  decorative landing-page style.
- Visual changes should be deliverable incrementally and remain easy to roll
  back.

## Open Questions

- None. The user approved the near-white refined prototype for production
  implementation.

## Requirements (Evolving)

- Improve hierarchy, spacing, typography, color balance, component consistency,
  and interaction feedback on desktop.
- Keep high-frequency actions efficient and preserve existing functionality.
- Avoid regressions to Android/mobile layouts and real synchronized data.
- Follow an Apple-inspired restrained productivity style: hierarchy through
  typography and whitespace, fewer visible borders, progressive disclosure of
  secondary actions, and purposeful motion.
- Preserve the existing teal identity and semantic P0/P1/P2 colors rather than
  imitating macOS chrome literally.
- Build an isolated desktop visual prototype before modifying the production
  renderer.
- Use synthetic lists and todos only; the prototype must not read client or
  server data.
- The second prototype pass must reduce the number of visible controls and
  surfaces, not merely restyle them.
- Default presentation should show task title and due state first; metadata,
  created time, and secondary actions should use progressive disclosure.
- Date filters should collapse behind one compact control until explicitly
  opened.
- Apply the approved prototype language to the production renderer at desktop
  widths above 980px.
- Preserve all current todo, sync, review, reminder, recurrence, search, drag,
  shortcut, and persistence behavior.
- Preserve the existing tablet/mobile presentation at 980px and below.

## Acceptance Criteria (Evolving)

- [x] The desktop workspace has clearer hierarchy and less visual noise.
- [x] Todo cards, priority columns, filters, toolbar, and sidebar share one
      consistent visual language.
- [x] Hover, focus, drag, completion, and loading feedback feel intentional.
- [x] Core workflows remain behaviorally unchanged.
- [x] Mobile layouts remain usable and regression-tested.
- [x] An isolated 1440px desktop prototype demonstrates the selected hierarchy,
      sidebar, toolbar, quick-add, priority columns, cards, and motion language.
- [x] The prototype contains only synthetic data and no production API calls.
- [x] The production desktop workspace matches the approved near-white visual
      hierarchy without changing domain behavior.
- [x] The desktop date filter is collapsed by default and exposes every current
      filter mode, date basis, and custom range when opened.
- [x] Metadata and secondary actions remain keyboard-accessible when visually
      disclosed on desktop.
- [x] Existing desktop shared scrolling and cross-priority drag behavior remain
      intact.

## Definition of Done

- Lint, typecheck, tests, and production build pass.
- Desktop and mobile screenshots are checked with isolated synthetic data.
- Reduced-motion and keyboard focus states are verified.
- No production data or infrastructure is used for visual QA.

## Out of Scope (Explicit)

- Replacing the current React/Electron stack.
- Changing synchronization or persistence contracts solely for visual work.
- A marketing-style landing page or decorative illustration system.
- Changing synchronization, persistence, server APIs, or mobile workflows.

## Technical Notes

- Likely areas: `src/renderer/src/styles.css`, the main workspace composition in
  `src/renderer/src/App.tsx`, and reusable renderer controls.
- Existing visual and responsive conventions must be inspected before selecting
  the final direction.
- The current desktop enhancement layer starts at `min-width: 981px`; the
  `max-width: 980px` and `max-width: 640px` rules already own tablet and mobile
  layout behavior.
- Visual QA currently has no automated viewport regression suite, so isolated
  synthetic screenshots are required at desktop, tablet, and phone widths.

## Audit Findings

- Too many controls use equal-weight white boxes and borders, especially the
  header and filter toolbar.
- The sidebar competes visually with the workspace instead of acting as quiet
  navigation.
- Todo metadata has almost the same visual weight as todo text, and persistent
  action icons add noise.
- The add-todo areas are tall enough to reduce first-screen task visibility.
- Surface, border, shadow, and focus values are partly tokenized but still use
  many unrelated hard-coded values.
- Hover and drag feedback exists, but focus, loading, empty, and error states do
  not yet share one interaction language.
- The completion animation is expressive but long for a high-frequency action.
- Prototype feedback: the first calm-workspace mockup still leaves too many
  polished controls visible at once, so the interface remains without a single
  dominant visual center.
- Prototype v2 feedback: the stronger reduction is substantially better, but it
  now reads as a clean, flat web productivity dashboard rather than a polished
  Apple-like native application.
- The target is not minimalism alone. It needs confident composition,
  typography, material depth, precise geometry, tactile controls, and subtle
  spring-like interaction feedback without restoring visual noise.
- Whitespace must feel intentionally composed rather than simply empty, and the
  interface should feel warm and premium rather than sterile or generic.
- The user approved this interpretation and requested a third isolated
  prototype pass to evaluate the result.
- Prototype v3 should use grouped-list surfaces rather than separate task cards,
  reserve translucent material for navigation and popovers, and add tactile
  micro-interactions without increasing the default control count.

## Research Notes

### Comparable Product Patterns

- Things-style personal tools use strong typography and spacing while keeping
  controls visually quiet until needed.
- Linear-style operational tools use a small surface hierarchy, consistent
  focus rings, and short state transitions rather than decorative motion.
- Todoist-style task interfaces keep task text primary and collapse secondary
  metadata and actions into compact rows or hover states.

### Prototype V3 Color Audit

- The cool neutral foundation (`#F5F5F7`, `#F6F6F8`, `#1C1C1E`) is appropriate
  for the Apple-inspired direction and should remain the main canvas rather
  than shifting the whole product into beige or cream.
- The teal accent (`#08786F`) has suitable contrast and preserves the existing
  product identity. It should remain limited to selection, completion, focus,
  and the primary add action.
- P0 and P2 contrast safely on light surfaces. P1 is closer to the AA boundary
  and should become slightly darker and less saturated.
- The current tertiary text (`#929298`) and created-date text (`#A1A1A7`) are too
  faint for small Windows text. Secondary information should be quieter through
  placement and disclosure, not insufficient contrast.
- Decorative hairlines may remain subtle, but interactive boundaries need a
  stronger token because current light borders can disappear on ordinary
  Windows LCDs.
- Recommended direction: keep the cool Apple-neutral canvas, add only a very
  slight green-gray temperature to navigation/material surfaces, and refine
  semantic colors. Avoid an overall warm cream theme that would weaken the
  utilitarian character and conflict with project palette constraints.
- The user requested a color-only prototype revision using this recommendation;
  layout, hierarchy, and interaction count must remain unchanged for a valid
  comparison.
- User feedback after the color revision: the numerical palette improvement is
  valid but not subjectively noticeable, and the large gray workspace may be
  the primary source of discomfort.
- The next color experiment should change the dominant canvas area rather than
  micro-adjusting accents: compare the current cool gray against a near-white
  content workspace while keeping a lightly tinted material sidebar.
- The user approved this experiment. The near-white pass changes only the
  workspace and toolbar canvas; all layout, surfaces, accents, and semantic
  colors remain fixed for comparison.

### Feasible Directions

**Approach A: Calm productivity workspace (recommended)**

- Keep the existing teal accent and P0/P1/P2 semantic colors.
- Reduce borders and card-like containers, strengthen typography and spacing,
  and use subtle surface elevation only where hierarchy needs it.
- Compact metadata and reveal secondary actions on hover or focus.
- Best balance of elegance, long-session comfort, and current workflow density.
- Selected by the user, with an explicit preference for Apple-like restraint.

**Approach B: High-density command workspace**

- Reduce vertical spacing and input heights aggressively, keep more metadata
  visible, and optimize for scanning many tasks at once.
- Most efficient, but less relaxed and less visually distinctive.

**Approach C: Soft personal planner**

- Use warmer surfaces, more visible priority tints, and more expressive motion.
- More personal and friendly, but risks returning to a card-heavy interface and
  reducing information clarity.

## Proposed Delivery Stages

1. Desktop-only visual foundation: surface/border/shadow/spacing tokens,
   typography hierarchy, quieter sidebar, and low-container toolbar.
2. Todo workspace refinement: compact add controls, clearer cards, consistent
   metadata chips, hover/focus actions, and priority header tint.
3. Motion and state polish: 120-220ms interaction feedback, shorter completion
   animation, clearer drag targets, reduced-motion parity, and stable loading.
4. Secondary surfaces: settings, review views, dialogs, empty/error states, and
   viewport regression screenshots.

## Decision (ADR-lite)

**Context**: The current interface gives too many controls and containers equal
visual weight, so there is no clear visual center.

**Decision**: Use the calm productivity workspace direction with Apple-inspired
restraint. The todo content is the visual center; navigation and secondary
commands remain quiet until needed.

**Consequences**: The redesign should reduce visible borders and persistent
actions without hiding important status information. It must remain a Windows
productivity interface, preserve semantic priority colors, and avoid decorative
macOS imitation.

**Prototype scope decision**: The user selected an isolated visual prototype
before any production renderer changes. The prototype should be interactive
enough to evaluate hover, filter, selection, and completion feel, but it is not
a second application implementation.
