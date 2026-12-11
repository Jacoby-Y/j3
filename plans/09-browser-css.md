# Plan 09: `.j3ui` features browsers have and we do not

**Status (2026-12-10): tier 1 is done, tier 2 is next.** Nothing below tier 1 is designed or started.

The goal: HTML and CSS written for a browser works in a `.j3ui` with few edits. The order is by how often real UI code
uses the feature, how badly a page breaks without it, and whether the author is told. It is a judgement, not a measurement.
Do it from the top; inside a tier the first items matter most. This covers native and web builds alike: both run the same `j3.ui` runtime.

**Fails** says what the author sees today:

- **silent**: accepted, drawn differently, no message. The worst kind.
- **warning**: printed, and that declaration or rule is dropped.
- **error**: the component does not compile.

How it was checked: about 550 declarations and 118 selectors, at-rules and variable uses through `j3c check`, about 160
elements, attributes and events through the compiler, and 72 small layouts drawn by `j3c run` and by Edge and compared by
eye. Items marked † come from `j3c doc css` / `j3c doc j3ui` only. The last section says how to repeat it.

## Tier 1: done

Items 1 to 20 are in, and from below 26 (logical properties), 46, 47 (but not `in oklch`), most of 60 and 61. How they behave is in `j3c doc css`
and `j3c doc j3ui`; tests are `stdlib/tests/browsercss_test.j3` and `forms_test.j3`. Left over from them:

- Tables: `<colgroup>`, `caption-side`, `display: table*` on other elements, real baseline alignment; the caption sits inside the table's border and
  background; a `rowspan` cell is painted under the backgrounds of the later rows.
- Forms: no reset button, no message for an empty `required` control (69 has the pseudo-classes).
- Key events come after the built-in action and cannot cancel it (40, `|preventDefault`). On a desktop, Shift with punctuation is named by the US layout.
- `calc()` in `border-radius` only when it comes to one unit; `value`, `src`, `alt` and `href` are not visible to attribute selectors.

## Tier 2: common, and hard to work around

| # | Missing | Today | Fails |
|---|---|---|---|
| 21 | `opacity` fades the element as one picture | each child fades by itself and shows what is under it; on an inline `span` it does nothing | silent |
| 22 | Borders with different sides on a rounded box | square strips that do not follow the radius | silent |
| 23 | Margin collapsing, between siblings and through the parent | margins add up, so text spacing doubles | silent |
| 24 | `position: sticky` at the `bottom`, `left` and `right` | only `top`; sticky footers and first columns scroll away | silent |
| 25 | `width: max-content`, `min-content`, `fit-content`, also `min-` and `max-` | invalid value | warning |
| 27 | `transition-property`, `-duration`, `-delay`, `-timing-function`; more than four transitions | only the shorthand, at most four | warning |
| 28 | `display: inline-flex`, `inline-grid`, `flow-root` | invalid value (`inline-block` works) | warning |
| 29 | `@media` range and more features: `(width >= 600px)`, `em` / `rem` bounds, `orientation`, `print`, nested groups | px `min-` / `max-` `width` and `height`, and the preference queries | warning |
| 30 | `::placeholder` and `::selection` | unsupported | warning |
| 31 | `@layer`, `@supports`, `@import` | skipped, with every rule inside them | warning |
| 32 | `\` escapes in class names: `.md\:flex`, `.w-1\/2` | selector rejected. With 31 and 33 this is what generated Tailwind CSS needs | warning |
| 33 | Modern colors: `oklch()`, `oklab()`, `hwb()`, `lab()`, `lch()`, `light-dark()`, relative colors, `color-mix()` in other spaces; `currentColor` as a background | `rgb()`, `hsl()`, hex, names, `color-mix(in srgb)` | warning |
| 34 | Grid tracks: `min-content`, `fit-content()`, `calc()`, `min()` inside `minmax()`, `repeat(auto-fit)` beside other tracks, `[names]`, `subgrid`; the `grid` and `grid-template` shorthands | a fixed set of track forms | warning |
| 35 | `word-break`, `text-wrap: balance`, `hyphens`, `tab-size` | unknown property (`overflow-wrap` works) | warning |
| 36 | Real bold and italic faces: `font-weight`, `font-style` in `@font-face`; weights between 400 and 700 | one face per family, synthetic bold from 600, sheared italic | warning |
| 37 | Generic and system fonts: `system-ui`, `monospace`, `sans-serif` | names without `@font-face` are skipped, so code is not monospace | silent |
| 38 | `::backdrop` | `backdrop-color`, our own property | warning |
| 39 | `style="..."`, `style:--x={v}`, `class={expr}` | `style:prop`, `class="{expr}"` | error |
| 40 | `on:mouseenter`, `on:mouseleave`, `on:scroll`, `on:click\|stop`, `\|once`, `\|preventDefault` | `:hover` in CSS only; `\|stop` on mouse down, up, context menu and wheel | error |
| 41 | `<a href>` opens a link, plus `target` and the middle click | `<a on:click>` only | error |
| 42 | SVG as people paste it: `circle`, `rect`, `line`, `polyline`, `g`, `width` / `height`, `fill` / `stroke` on `<svg>`, `stroke-linecap`, `stroke-linejoin` | `path` only. Lucide and Heroicons icons do not compile | error |
| 43 | SVG line ends: `butt` is the default | always round, so every stroke is a little too long | silent |
| 44 | A page taller than the window scrolls | no page scrollbar; a box must ask with `overflow: auto` | silent |

## Tier 3: noticed on polished pages

| # | Missing | Today | Fails |
|---|---|---|---|
| 45 | CSS triangles: borders around a zero-size box meet at an angle | nothing is drawn | silent |
| 47 | Gradients `in oklch` and other color spaces | invalid value | warning |
| 48 | `border-style` per side (`border-top-style`, two values), `double`, `hidden`, `thin` / `medium` | one style for the box | warning |
| 49 | Filters in any order, `drop-shadow()`, `opacity()`, rem lengths; `backdrop-filter` with several functions; `-webkit-backdrop-filter` | a fixed order; blur only for the backdrop | warning |
| 50 | `translate3d()`, `translateZ(0)`, `rotateX()`, `perspective()` and the 3D properties | 2D only; `rotate-x` / `rotate-y` are our own | warning |
| 51 | `em` in `box-shadow` and `text-shadow`; `calc()` in shadows, `opacity`, `z-index` | px only | warning |
| 52 | `text-decoration` color, style, thickness; `text-underline-offset`; two lines at once; drawn in the parent's color | one line in each run's own color | silent in the shorthand, else warning |
| 53 | List markers: `list-style`, `::marker`, `<ol>` numbers, `start` | none; `li::before` by hand | silent |
| 54 | `content`: `attr()`, `counter()`, several parts; `counter-reset`, `counter-increment` | one string | warning |
| 55 | `@container` and `cqw` units | the window's size only | warning |
| 56 | Units `ch`, `dvh`, `svh`, `lvh`, `pt`, `lh`; `env(safe-area-inset-*)` | invalid value. In a browser build `dvh` can be `vh` | warning |
| 57 | Cursors: the diagonal and one-sided resize shapes, `none`, `copy`, `zoom-in`, `url()`, ... | 16 of them | warning |
| 58 | `-webkit-line-clamp` with `display: -webkit-box` | `line-clamp` | warning |
| 59 | Small values: `line-height: 150%`, `opacity: 50%`, `font-size: small`, `border-radius: 10px / 20px`, `overscroll-behavior: none`, `justify-content: normal`, `image-rendering: crisp-edges`, `pointer-events: all` | invalid value | warning |
| 60 | Small properties: `background-position-x`, `-y`, `background-origin` | unknown property | warning |
| 62 | One bad selector drops its whole rule | only the bad one is dropped (`.a, .q:bogus` still styles `.a`), so a rule can apply here and not in a browser | warning |
| 63 | `animation-play-state`, `@starting-style`, `transition-behavior: allow-discrete` | unknown; enter and leave effects are `transition:fade` in markup | warning |
| 64 | `mask-image: url()`, `mask-size`, the `mask` shorthand, `clip-path: path()` | gradient masks, basic shapes | warning |
| 65 | `mix-blend-mode` beyond multiply, screen and overlay; `background-blend-mode`; `background-clip: padding-box`; `background-attachment` | invalid or unknown | warning |
| 66 | `<input type="number">` with steppers and a numeric `bind:value`; `date`, `time`, `file`, `submit`, `hidden` | accepted and drawn as a plain text box | silent |
| 67 | `<select>` shows its first option when nothing is chosen; `<optgroup>`, `size` | an empty box; the others do not compile | silent / error |
| 68 | `hidden`, `inert`, `lang`, `dir`; a meaning for `aria-hidden`, `aria-expanded`, `aria-labelledby`, `aria-checked`, `aria-current` (selectors see them, screen readers do not) | unknown attribute / text only | error / silent |
| 69 | Form checks: `:required`, `:invalid`, `:read-only`, `:indeterminate`, `pattern`, `<input list>` with `<datalist>` | none | warning / error |

## Tier 4: rare in app UI

70. `float` and `clear`; `columns`; `shape-outside`.
71. `:has()` and `:not()` with complex arguments; `:nth-child(n of .x)`; `:dir()`, `:lang()`, `:target`, `:modal`, `:popover-open`.
72. `::first-line`, `::first-letter`, `::-webkit-scrollbar*` (`scrollbar-color` and `scrollbar-width` work), slider and progress parts.
73. `resize` on boxes and textareas; `scrollbar-gutter`; classic scrollbars that take layout space (ours overlay the content).
74. CSS anchor positioning (`anchor-name`, `position-area`), `popovertarget`, `popover="auto"`.
75. `font-feature-settings`, `font-variation-settings`, variable fonts, small caps; kerning and subpixel glyph positions †.
76. `direction`, `unicode-bidi`, `writing-mode`.
77. Scroll-driven animation, view transitions, `animation-composition`, `offset-path`, `linear()` easing.
78. `{@html}`, `{#key}`, `bind:clientWidth`, `contenteditable`, `on:paste`, `on:transitionend`, `on:load`.
79. `<hr>` without a slash (`<br>`, `<img>` and `<input>` work without it).
80. `<video>`, `<audio>`, `<iframe>`, `<picture>`. An iframe or video could only be a browser-build feature.

## Needs your decision first

- **Browser default styles.** `h1` is body-sized, `p` and `ul` have no margins, text boxes and selects have no look. This is
  on purpose today and a CSS reset hides most of it. An opt-in sheet (say `[ui] defaults = "browser"`) would let plain
  HTML look right without changing existing projects.
- **Items that change how existing projects look.** 21 to 24, 37, 43 to 45, 52, 53, 62 and 67 alter pages that compile today, so
  goldens move. Tier 1 switched everyone (3, 4, 5, 14, 15 and 20 did the same); do that again, or put them behind one setting.
- **How far to go for Tailwind.** 7, 12 and 26 are in; 31, 32 and 33 are what is left of the price. If it is not a goal, 31 and 32 drop to tier 4.

## Suggested next batch

22, 23 and 24 (silent, common in text pages and lists), then 25, 27, 28, 29 and 30, which are parser work with small layout changes.

## Repeating the check

1. `j3c new p --template ui`, then put one declaration per line in `p/ui/theme.css` as `.aN { ... }`. `j3c check p` names the
   line of each one the parser rejects. Ignore its `[duplicate-decl]` style lint lines.
2. For markup, write one snippet at a time into `p/ui/Screen.j3ui`; the compiler stops at the first unknown name.
3. Being accepted proves little. Put the same markup and CSS in an `.html` file with the same font, take
   `j3c run --headless --frames 10 --screenshot a.png` and a headless browser screenshot, and compare. A `var()` value is
   only checked when an element uses it, so step 1 misses item 6.
