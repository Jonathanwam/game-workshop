## A. Critique

The city capture reads like a map. The steep camera hides the storefront faces, the awning stripes appear to float, and the hero’s cap and backpack do most of the work of identifying them. The zombies read as different sizes, but their similar silhouettes and small expressions make the fast and slow types harder to distinguish at a glance.

On Mars, repeated rock shapes and uniform orange ground flatten the canyon. The rock and dome overlap obscures the outpost, and the thin crate wireframe is easy to miss. Across both levels, heavy shadows swallow the details that would make the characters and props feel like toys.

## B. Procedural redesign

The [build specification](D:/Projects/GameWorkshop/docs/art-reports/ZombieDashLook_2026-11-25/codex_design/design_spec.md) gives metre-scale primitive recipes for every requested object, the hex palette, shared-kit ownership, collision checks, and the image edit prompts.

- **[PROPOSED] Camera and light.** Use a 40° vertical FOV with eye offset `(+0.65, +10.6, +13.1)` and aim offset `(0, +0.90, −1.60)` from the hero’s feet. The 33° downward pitch shows more of the route ahead and gives the facades and crate visible sides. Use warm directional light, cool hemisphere fill, ACES tone mapping, and one 2048² shadow map.
- **[PROPOSED] City and characters.** Build recessed storefronts, attached scalloped awnings, and quiet paving detail. Give the hero a distinct cap or helmet and yellow pack. Give fast zombies a forward lean and compact stride, and big zombies broad shoulders and a slow, rolling gait. Use navy contours on the actors.
- **[PROPOSED] Mars and gameplay cues.** Fit varied beveled rock profiles to the authored wall boxes, tuck a compact dome into the left clearing, and use flush cyan corner accents for crate selection. The 1.8 × 1.2 × 1.8 m crate, 0.60 m side gaps, and 1.4 m exit trigger are preserved. The existing `mars-jump` and `mars-schema2` variants clear the crate. The standard `mars` variant’s jump peaks below it.

## C. Mockup edits

The built-in image tool edited each supplied gameplay capture using the corresponding family mockup as style reference. The verified PNGs are 1672 × 941. They show the intended treatment and approximate the new camera perspective.

### Five-line summary

- [Design spec](D:/Projects/GameWorkshop/docs/art-reports/ZombieDashLook_2026-11-25/codex_design/design_spec.md) covers the procedural build and preserves the authored collider dimensions and IDs.
- Estimated busiest frames are **230–380 draw calls for City** and **205–340 for Mars**, including shadows.
- [mockup_city_zombies.png](D:/Projects/GameWorkshop/docs/art-reports/ZombieDashLook_2026-11-25/codex_design/mockup_city_zombies.png)
- [mockup_mars_crate_highlight.png](D:/Projects/GameWorkshop/docs/art-reports/ZombieDashLook_2026-11-25/codex_design/mockup_mars_crate_highlight.png)
- [mockup_mars_base.png](D:/Projects/GameWorkshop/docs/art-reports/ZombieDashLook_2026-11-25/codex_design/mockup_mars_base.png)