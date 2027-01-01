# Prime Media public navigation: text-only hover menus

## Requested interaction
- Main category labels have no arrows, chevrons, or dropdown icons.
- Hovering a desktop category label immediately reveals its own submenu.
- Moving the pointer from the label into the submenu keeps it open.
- Moving away closes the submenu.
- No click is required to reveal a desktop category menu.
- Mobile continues to use tap-to-open section menus.
- Keyboard focus and Escape/arrow-key navigation remain supported.

## Implementation
- Added dedicated hover handlers for primary categories, independent of the optional topic-menu click preference.
- Removed the category caret markup and styling.
- Added a regression test for text-only hover navigation.

## Safety
- No production website, Supabase project, database, or Cloudflare deployment was changed.
