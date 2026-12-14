import { layOutStrip, SYSTEM_CONTROL_ITEM_GAP } from './controls';
import {
  getTabBarEdge,
  getTabBarFrame,
  getVerticalBar,
  VERTICAL_BAR_ITEM_SIZE,
} from './geometry';
import { expand } from './rect';
import type {
  UseSystemHeaderItemsOptions,
  UseSystemHeaderItemsResult,
} from './systemHeader';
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
 *
 * Items only fit in a stretch of the column the tab bar leaves free (with the system's gap next to it), so two short
 * stretches on either side of it don't add up to a slot. `0` when there's no room for a single item, not even an
 * overflow menu button: then {@link collapseVerticalHeaderItems} leaves only the items that can't go into a menu, so
 * nothing lands on the tab bar. `null` where UIKit doesn't put bars in a vertical bar.
 */
export function verticalHeaderSlotBudget(
  metrics: GranularSafeAreaMetrics,
  headerBackVisible: boolean
): number | null {
  const bar = getVerticalBar(metrics);
  if (!bar || !bar.acceptsControls) return null;
  const { column } = bar;
  const items = {
    x: column.x,
    y: bar.top,
    width: column.width,
    height: Math.max(0, bar.bottom - bar.top),
  };
  const tabBar = getTabBarFrame(metrics);
  const taken =
    tabBar && getTabBarEdge(metrics) === bar.edge
      ? [expand(tabBar, SYSTEM_CONTROL_ITEM_GAP)]
      : [];
  const { availableSlots } = layOutStrip(
    bar.edge,
    items,
    taken.map((frame) => ({ ...frame, x: column.x, width: column.width })),
    VERTICAL_BAR_ITEM_SIZE
  );
  return Math.max(0, availableSlots - (headerBackVisible ? 1 : 0));
}

export function autoHeaderBudget(
  metrics: GranularSafeAreaMetrics | null,
  {
    maxVerticalItems,
    headerBackVisible = true,
  }: Pick<UseSystemHeaderItemsOptions, 'maxVerticalItems' | 'headerBackVisible'>
) {
  return metrics && maxVerticalItems === 'auto'
    ? verticalHeaderSlotBudget(metrics, headerBackVisible)
    : null;
}

type GenericHeaderItem = Record<string, unknown>;

function isRecord(item: unknown): item is GenericHeaderItem {
  return typeof item === 'object' && item !== null;
}

function isSpacing(item: unknown): boolean {
  return isRecord(item) && item.type === 'spacing';
}

function canCollapse(item: unknown): item is GenericHeaderItem {
  return (
    isRecord(item) &&
    (item.type === 'button' || (item.type === 'menu' && isRecord(item.menu)))
  );
}

// Native-stack has no disabled submenu. Every leaf must carry the disabled flag,
// including actions inside submenus. A previously captured press must also be harmless.
function disabledEntry(item: unknown): unknown {
  if (!isRecord(item)) return item;
  if (Array.isArray(item.items))
    return { ...item, items: item.items.map(disabledEntry) };
  return { ...item, disabled: true, onPress: ignorePress };
}

function ignorePress() {}

function toOverflowMenuEntry(item: GenericHeaderItem): GenericHeaderItem {
  if (item.type === 'button') {
    const entry: GenericHeaderItem = {
      type: 'action',
      label: typeof item.label === 'string' ? item.label : '',
      onPress: item.disabled === true ? ignorePress : item.onPress,
    };
    if (item.icon !== undefined) entry.icon = item.icon;
    if (item.disabled !== undefined) entry.disabled = item.disabled;
    if (item.selected === true) entry.state = 'on';
    if (item.description !== undefined) entry.description = item.description;
    if (item.destructive !== undefined) entry.destructive = item.destructive;
    if (item.state !== undefined) entry.state = item.state;
    return entry;
  }
  const menu = isRecord(item.menu) ? item.menu : {};
  const actions: unknown[] = Array.isArray(menu.items) ? menu.items : [];
  const entry: GenericHeaderItem = {
    type: 'submenu',
    label:
      typeof item.label === 'string'
        ? item.label
        : typeof menu.title === 'string'
          ? menu.title
          : '',
    items: item.disabled === true ? actions.map(disabledEntry) : actions,
  };
  if (item.icon !== undefined) entry.icon = item.icon;
  if (menu.layout !== undefined) entry.layout = menu.layout;
  if (menu.multiselectable !== undefined) {
    entry.multiselectable = menu.multiselectable;
  }
  return entry;
}

function countSlots(items: readonly unknown[] = []) {
  let fixed = 0;
  let flexible = 0;
  for (const item of items) {
    if (isSpacing(item)) continue;
    if (canCollapse(item)) flexible++;
    else fixed++;
  }
  return { fixed, flexible };
}

/**
 * Collapses excess vertical-bar header items into a trailing ellipsis `menu` item when the number of interactive items
 * exceeds `maxItems`. Spacers before the cut are preserved; items that can't live inside a native `UIMenu` (custom
 * elements, or a `menu` item without its `menu`) remain visible.
 *
 * `maxItems` of `0`, which {@link verticalHeaderSlotBudget} gives when there's no room for a single item, leaves only
 * the items that can't go into a menu: an overflow menu button would land on the tab bar too.
 */
export function collapseVerticalHeaderItems<Item>(
  items: readonly Item[] | undefined,
  maxItems: number | null | undefined,
  overflowMenu?: OverflowMenuOptions
): Item[] | undefined {
  if (!items) return undefined;
  if (maxItems == null || !Number.isFinite(maxItems)) return [...items];
  const cap = Math.max(0, Math.floor(maxItems));
  const { fixed, flexible } = countSlots(items);
  if (cap === 0)
    return items.filter((item) => !isSpacing(item) && !canCollapse(item));
  if (fixed + flexible <= cap || flexible === 0) return [...items];

  // Reserve every custom element first, even those after the last visible button.
  let remaining = Math.max(0, cap - fixed - 1);
  const kept: Item[] = [];
  const overflowEntries: GenericHeaderItem[] = [];
  for (const item of items) {
    if (isSpacing(item)) {
      if (kept.length > 0 && overflowEntries.length === 0 && remaining > 0)
        kept.push(item);
    } else if (!canCollapse(item)) {
      kept.push(item);
    } else if (remaining > 0) {
      kept.push(item);
      remaining--;
    } else {
      overflowEntries.push(toOverflowMenuEntry(item));
    }
  }

  const menuButton: GenericHeaderItem = {
    type: 'menu',
    label: overflowMenu?.label ?? 'More',
    icon: overflowMenu?.icon ?? { type: 'sfSymbol', name: 'ellipsis' },
    menu: { items: overflowEntries },
  };

  return [...kept, menuButton as Item];
}

type HeaderItems<Item> = Pick<
  UseSystemHeaderItemsOptions<Item>,
  'headerLeftItems' | 'headerRightItems' | 'maxVerticalItems' | 'overflowMenu'
>;

/** Allocate one shared column. Fixed items on either side take priority over buttons. */
function allocateHeaderSlots(
  { headerLeftItems, headerRightItems, maxVerticalItems }: HeaderItems<unknown>,
  autoBudget: number | null
) {
  const auto = maxVerticalItems === 'auto';
  const budget = auto
    ? autoBudget
    : maxVerticalItems === undefined
      ? null
      : Math.max(1, Math.floor(maxVerticalItems));
  if (budget === null || !Number.isFinite(budget)) return null;

  const left = countSlots(headerLeftItems);
  const right = countSlots(headerRightItems);
  const available = Math.max(0, budget - left.fixed - right.fixed);
  // When just one flexible slot is available, the left side gets it. A numeric
  // cap promises an overflow button on each side even when it can't all fit.
  const leftSlots = Math.min(
    left.flexible,
    available - (available > 1 && right.flexible > 0 ? 1 : 0)
  );
  const rightSlots = available - leftSlots;
  function cap(fixed: number, slots: number) {
    return auto && slots === 0 ? 0 : fixed + Math.max(1, slots);
  }
  return {
    left: cap(left.fixed, leftSlots),
    right: cap(right.fixed, rightSlots),
  };
}

export function selectHeaderItems<Item>(
  options: HeaderItems<Item>,
  autoBudget: number | null
) {
  const { headerLeftItems, headerRightItems, overflowMenu } = options;
  const caps = allocateHeaderSlots(options, autoBudget);
  if (!caps) return { headerLeftItems, headerRightItems };
  return {
    headerLeftItems: collapseVerticalHeaderItems(
      headerLeftItems,
      caps.left,
      overflowMenu
    ),
    headerRightItems: collapseVerticalHeaderItems(
      headerRightItems,
      caps.right,
      overflowMenu
    ),
  };
}

const EMPTY_ITEMS: readonly never[] = Object.freeze([]);

/** Only a zero cap drops actions. Read the source lists before converting or wrapping their handlers. */
export function headerItemsResult<Item>({
  options,
  shown,
  autoBudget,
}: {
  options: UseSystemHeaderItemsOptions<Item, object>;
  shown: boolean;
  autoBudget: number | null;
}): UseSystemHeaderItemsResult<Item> {
  const caps =
    shown && options.enabled !== false && options.maxVerticalItems === 'auto'
      ? allocateHeaderSlots(options, autoBudget)
      : null;
  function omitted(
    items: readonly Item[] | undefined,
    cap: number | undefined
  ): readonly Item[] {
    if (cap !== 0 || !items) return EMPTY_ITEMS;
    const actions = items.filter(canCollapse);
    return actions.length ? actions : EMPTY_ITEMS;
  }
  return {
    shown,
    omittedLeftItems: omitted(options.headerLeftItems, caps?.left),
    omittedRightItems: omitted(options.headerRightItems, caps?.right),
  };
}
