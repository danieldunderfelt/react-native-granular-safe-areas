import {
  getTabBarEdge,
  getTabBarFrame,
  getVerticalBar,
  VERTICAL_BAR_ITEM_SIZE,
} from './geometry';
import type { GranularSafeAreaMetrics } from './types';

/** Customizes the overflow menu item created when `maxVerticalItems` collapses excess vertical-bar items. */
export type OverflowMenuOptions = {
  /** Label for the collapsed overflow menu button. Defaults to `'More'`. */
  label?: string;
  /** Icon for the collapsed overflow menu button. Defaults to `{ type: 'sfSymbol', name: 'ellipsis' }`. */
  icon?: unknown;
};

/**
 * Computes the stable number of vertical-bar slots available for header items from the column height, status cluster,
 * back button, and any vertical tab bar — intentionally independent of the header items currently rendered, so
 * collapsing or expanding items never oscillates.
 */
export function verticalHeaderSlotBudget(
  metrics: GranularSafeAreaMetrics,
  headerBackVisible: boolean
): number | null {
  const bar = getVerticalBar(metrics);
  if (!bar || !bar.acceptsControls) return null;
  let availableHeight = bar.bottom - bar.top;
  const tabBar = getTabBarFrame(metrics);
  if (tabBar && getTabBarEdge(metrics) === bar.edge) {
    const tabTop = Math.max(bar.top, tabBar.y);
    const tabBottom = Math.min(bar.bottom, tabBar.y + tabBar.height);
    if (tabBottom > tabTop) {
      availableHeight -= tabBottom - tabTop + 8;
    }
  }
  const totalSlots =
    availableHeight >= VERTICAL_BAR_ITEM_SIZE
      ? Math.floor((availableHeight + 8) / (VERTICAL_BAR_ITEM_SIZE + 8))
      : 0;
  return Math.max(1, totalSlots - (headerBackVisible ? 1 : 0));
}

type GenericHeaderItem = Record<string, unknown>;

export function isSpacingHeaderItem(item: unknown): boolean {
  return (
    typeof item === 'object' &&
    item !== null &&
    (item as GenericHeaderItem).type === 'spacing'
  );
}

function isCollapsibleItem(item: unknown): boolean {
  if (typeof item !== 'object' || item === null) return false;
  const type = (item as GenericHeaderItem).type;
  return type === 'button' || type === 'menu';
}

function toOverflowMenuEntry(
  item: GenericHeaderItem
): GenericHeaderItem | null {
  if (item.type === 'button') {
    const entry: GenericHeaderItem = {
      type: 'action',
      label: typeof item.label === 'string' ? item.label : '',
      onPress: item.onPress,
    };
    if (item.icon !== undefined) entry.icon = item.icon;
    if (item.disabled !== undefined) entry.disabled = item.disabled;
    if (item.selected === true) entry.state = 'on';
    if (item.description !== undefined) entry.description = item.description;
    if (item.destructive !== undefined) entry.destructive = item.destructive;
    if (item.state !== undefined) entry.state = item.state;
    return entry;
  }
  if (
    item.type === 'menu' &&
    typeof item.menu === 'object' &&
    item.menu !== null
  ) {
    const menu = item.menu as GenericHeaderItem;
    const entry: GenericHeaderItem = {
      type: 'submenu',
      label:
        typeof item.label === 'string'
          ? item.label
          : typeof menu.title === 'string'
            ? menu.title
            : '',
      items: Array.isArray(menu.items) ? menu.items : [],
    };
    if (item.icon !== undefined) entry.icon = item.icon;
    if (menu.layout !== undefined) entry.layout = menu.layout;
    if (menu.multiselectable !== undefined) {
      entry.multiselectable = menu.multiselectable;
    }
    return entry;
  }
  return null;
}

/**
 * Collapses excess vertical-bar header items into a trailing ellipsis `menu` item when the number of interactive items
 * exceeds `maxItems`. Spacers before the cut are preserved; custom element items cannot live inside a native `UIMenu`
 * and remain visible.
 */
export function collapseVerticalHeaderItems<Item>(
  items: readonly Item[] | undefined,
  maxItems: number | null | undefined,
  overflowMenu?: OverflowMenuOptions
): Item[] | undefined {
  if (!items) return undefined;
  if (maxItems == null || !Number.isFinite(maxItems)) return [...items];
  const cap = Math.max(1, Math.floor(maxItems));
  const interactiveCount = items.filter(
    (item) => !isSpacingHeaderItem(item)
  ).length;
  if (interactiveCount <= cap) return [...items];

  const keepSlots = Math.max(0, cap - 1);
  const kept: Item[] = [];
  const overflowEntries: GenericHeaderItem[] = [];
  const uncollapsibleOverflow: Item[] = [];
  let keptInteractive = 0;

  for (const item of items) {
    if (isSpacingHeaderItem(item)) {
      if (keptInteractive > 0 && keptInteractive < keepSlots) {
        kept.push(item);
      }
      continue;
    }
    if (keptInteractive < keepSlots) {
      kept.push(item);
      keptInteractive += 1;
      continue;
    }
    if (isCollapsibleItem(item)) {
      const entry = toOverflowMenuEntry(item as GenericHeaderItem);
      if (entry) overflowEntries.push(entry);
    } else {
      uncollapsibleOverflow.push(item);
    }
  }

  if (overflowEntries.length === 0) {
    return [...items];
  }

  const menuButton: GenericHeaderItem = {
    type: 'menu',
    label: overflowMenu?.label ?? 'More',
    icon: overflowMenu?.icon ?? { type: 'sfSymbol', name: 'ellipsis' },
    menu: { items: overflowEntries },
  };

  return [...kept, ...uncollapsibleOverflow, menuButton as Item];
}
