# Lucide SVG subset

Version: **0.468.0** (pinned).
Source: https://github.com/lucide-icons/lucide/tree/0.468.0/icons

`icons.svg` contains 43 upstream SVGs combined into `<symbol>` elements. Geometry
is unchanged; the calling SVG supplies size, stroke, and color. The original
upstream license, including its Feather attribution, is retained in `LICENSE`.
These third-party terms do not select a license for WisNuSite's own source code.

The sprite is bundled into the frontend Docker image. There is no CDN, web-font
download, runtime package installation, or React dependency. `frontend/icons.js`
provides `uiIcon(name)` for dynamic markup; static controls use the same SVG sprite.
Decorative SVGs are hidden from assistive technology; accessible names belong on
their buttons. Retain text for primary actions.

To update, choose an explicit upstream version, retrieve the required SVGs and its
LICENSE, rebuild the symbol sprite, record the version here and in `icons.js`, and
run `node scripts/check_icons.cjs`. Never mix unrelated icon styles in the sprite.
