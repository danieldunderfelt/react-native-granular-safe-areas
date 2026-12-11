import { fixtures } from '../fixtures';
import { getSystemControls } from '../geometry';
import {
  collapseVerticalHeaderItems,
  verticalHeaderSlotBudget,
} from '../headerOverflow';
import type { GranularSafeAreaMetrics } from '../types';

/** The Duo closed in landscape (column from y 82 to 432) with a vertical tab platter at `y`, `height` tall. */
const withTabPlatter = (y: number, height: number): GranularSafeAreaMetrics => {
  const platter = { x: 24, y, width: 48, height };
  return {
    ...fixtures.iPhoneDuoOuterLandscape,
    systemBars: [platter],
    tabBarEdge: 'left',
    tabBarFrame: platter,
  };
};

const onPress = () => {};
const button = (label: string) => ({ type: 'button', label, onPress });
const custom = { type: 'custom', element: null };

describe('verticalHeaderSlotBudget', () => {
  it('is 0 when a tall tab platter leaves no room for an item', () => {
    // A 270 pt platter: 60 pt above it, which the back button takes, and 4 pt below.
    const metrics = withTabPlatter(150, 270);
    expect(verticalHeaderSlotBudget(metrics, true)).toBe(0);
    expect(verticalHeaderSlotBudget(metrics, false)).toBe(1);
  });

  it("doesn't add up two stretches on either side of the tab platter that are each too short", () => {
    // 40 pt above the platter and 40 pt below it, each less than a 48 pt item.
    expect(verticalHeaderSlotBudget(withTabPlatter(130, 254), false)).toBe(0);
  });

  it('counts the slots the controls strip counts where nothing is in the column yet', () => {
    for (const metrics of [
      fixtures.iPhoneDuoOuterPortrait,
      fixtures.iPhoneDuoInnerSplitLeft,
      fixtures.iPhoneDuoInnerSplitRight,
      { ...fixtures.iPhoneDuoOuterLandscape, systemBars: [] },
    ]) {
      expect(verticalHeaderSlotBudget(metrics, false)).toBe(
        getSystemControls(metrics)!.availableSlots
      );
    }
    expect(
      verticalHeaderSlotBudget(fixtures.iPhoneDuoInnerPortrait, true)
    ).toBe(null);
  });
});

describe('collapseVerticalHeaderItems', () => {
  it("leaves only the items that can't go into a menu when there's no room at all", () => {
    expect(
      collapseVerticalHeaderItems(
        [button('One'), { type: 'spacing', spacing: 8 }, custom, button('Two')],
        0
      )
    ).toEqual([custom]);
    expect(collapseVerticalHeaderItems([button('One')], 0)).toEqual([]);
  });

  it("keeps a menu item without its menu visible, like other items that can't go into the menu", () => {
    const broken = { type: 'menu', label: 'Filter' };
    const collapsed = collapseVerticalHeaderItems(
      [button('One'), button('Two'), broken],
      2
    ) as Record<string, unknown>[];
    expect(collapsed).toHaveLength(3);
    expect(collapsed[0]).toEqual(button('One'));
    expect(collapsed[1]).toBe(broken);
    expect(collapsed[2]).toMatchObject({
      type: 'menu',
      label: 'More',
      menu: { items: [{ type: 'action', label: 'Two' }] },
    });
  });
});
