# META 3.0 — Design System & Visual Refinement

**Last Updated:** 2026-12-20  
**Direction:** 70% minimalism / 20% personality / 10% gamification — zero AI slop.  
**Source of Truth:** `src/index.css` (CSS custom properties, Tailwind v4).

---

## 1. Typography (Max 2 Families)

- **Interface (`--font-interface`):** `'Inter', -apple-system, BlinkMacSystemFont, sans-serif` — controls, cards, navigation, metrics, dense lists.
- **Editorial (`--font-editorial`):** `'Newsreader', Georgia, serif` — greetings, reflective/editorial Orion responses (user preference `Sans / Serif`).
- Base body line-height: `1.6`, letter-spacing: `-0.01em`, antialiasing enabled.

## 2. Preserved Themes

| Theme Key | Display Name | Mode | Primary Background | Primary Accent |
| :--- | :--- | :--- | :--- | :--- |
| `claude` | Carvão e Terracota | Dark | `#141413` | `#D97757` |
| `obsidian` | Obsidiana e Esmeralda | Dark | `#111312` | `#5EEAD4` |
| `sage` | Sálvia e Creme | Light | `#FAF8F5` | `#1B6B52` |
| `terracotta` | Terracota e Areia | Light | `#FAF4EC` | `#B84A2C` |
| `glass` | Liquid Glass | Dark (translucent) | `#050811` + subtle radial mesh | `#7DD3FC` |

## 3. WCAG 2.1 AA Contrast Audit & Refinements (Phase 8)

All primary text, muted text, accent button, rose pill, amber pill, and dock inactive pairs were mathematically audited (`target >= 4.5:1`).

| Theme | Token Pair | Before | After | Status |
| :--- | :--- | ---: | ---: | :--- |
| `sage` | `--pastel-amber-fg` / `--pastel-amber-bg` | `#B87314` / `#FBE8C8` (**3.18:1**) | `#8A530B` / `#FBE8C8` (**5.26:1**) | Fixed (AA PASS) |
| `terracotta` | `--pastel-amber-fg` / `--pastel-amber-bg` | `#A8640E` / `#FBE6C2` (**3.83:1**) | `#8A500A` / `#FBE6C2` (**5.32:1**) | Fixed (AA PASS) |
| `terracotta` | `--nav-dock-inactive` / `--nav-dock-bg` | `#8A766D` / `#FFFDF9` (**4.22:1**) | `#756259` / `#FFFDF9` (**5.67:1**) | Fixed (AA PASS) |
| `claude` | All 7 checked pairs | 4.80–16.18:1 | Unchanged | AA PASS |
| `obsidian` | All 7 checked pairs | 4.90–16.82:1 | Unchanged | AA PASS |

## 4. Motion & Ergonomics Rules

- Respect `prefers-reduced-motion` (`MotionConfig reducedMotion="user"`).
- Drive BottomNav pill and tab feedback via GPU-composited `transform`/`opacity` (zero animated `backdrop-filter`).
- Minimum interactive touch target: 44px on mobile.
- Single clear primary CTA per section; avoid nested cards without functional grouping.

## 5. Browser Visual Audit Findings (`http://localhost:3000`, 2026-12-20)

Verified via headless browser at desktop (`1280x800`) and mobile (`390x844`) with **zero console errors**:

| Severity | Screen | Finding | Recommended Fix |
| :--- | :--- | :--- | :--- |
| **Medium** | `OnboardingFlow` (expanded) | Expanding `"Já tenho conta ou backup"` creates an internal scrollbar and clips the lower half of `"O sistema para quem executa de verdade"` behind `"Começar agora"` (`1280x800` and `390x844`). | Switch hero + actions container to natural vertical flow with `overflow-y-auto` on the whole sheet or tighten vertical spacing when expanded. |
| **Medium** | `HomeView` (`390x844`) | In the quick-action row (`Missão`, `IA Planejar`, `Foco`, `Loja`), the 4th pill `"Loja"` extends past the `375px` container and is clipped on the right edge without horizontal scroll. | Use a responsive 4-column grid or slightly tighter horizontal padding (`px-2.5 text-[13px]`) so all 4 pills fit cleanly on `390px` viewports. |
| **Low** | `HomeView` (`1280x800`) | At `y=0` scroll, the floating bottom navigation pill overlaps the bottom of the `"Hábitos diários"` card (`+10 XP por dia` / `"+ Criar hábito"`). | Increase bottom padding on the scroll container (`pb-28`) or adjust card spacing on shorter desktop viewports (`800px` height). |

## 6. Figma Integration Note

Figma MCP is authenticated with a read-only (**`View`**) seat on the owner's Starter team. Because the current seat is read-only, no new editable Figma file was created remotely; this document serves as the canonical token reference until an editable seat or local export is used.
