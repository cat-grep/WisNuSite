/* Lucide 0.468.0 SVG subset, hosted locally. See vendor/lucide/LICENSE. */
function uiIcon(name) {
 if (!/^[a-z0-9-]+$/.test(name || '')) throw new Error('Invalid icon name');
 return `<svg class="ui-icon" data-icon="${name}" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><use href="vendor/lucide/icons.svg?v=43#${name}"></use></svg>`;
}
