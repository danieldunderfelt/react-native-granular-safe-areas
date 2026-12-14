#import <CoreGraphics/CoreGraphics.h>
#include <iomanip>
#include <iostream>

// Only the UIKit value type is unavailable in a macOS host process.
struct UIEdgeInsets { CGFloat top, left, bottom, right; };
static constexpr UIEdgeInsets UIEdgeInsetsZero{};
#include "../../../ios/GSAInsets.h"
#include "NativeChecks.h"

static CGRect readRect()
{
  CGFloat x, y, width, height;
  std::cin >> x >> y >> width >> height;
  return CGRectMake(x, y, width, height);
}

static std::vector<GSARegion> readRegions()
{
  size_t count;
  std::cin >> count;
  std::vector<GSARegion> result(count);
  for (auto &region : result) {
    region.frame = readRect();
    std::cin >> region.edge >> region.side >> region.owner >> region.band >> region.covers;
  }
  return result;
}

int main()
{
  checkNative();
  std::cout << std::setprecision(12);
  int edges, axes;
  bool dynamic, granular, offset;
  CGFloat spacing;
  while (std::cin >> edges >> axes >> dynamic >> granular >> offset >> spacing) {
    auto element = readRect();
    const auto original = element;
    auto visible = readRect();
    UIEdgeInsets padding;
    std::cin >> padding.top >> padding.right >> padding.bottom >> padding.left;
    auto regions = readRegions();
    auto bands = readRegions();
    auto coverage = readRegions();
    if (!std::cin) return 1;

    const auto policy = GSAApplyScrollPolicy(element, visible, axes, edges, dynamic, granular);
    if (!policy.useRegions) regions = GSABandsThatCover(bands, coverage, visible, spacing);
    const auto out = GSAInsetsForElement(
        element, visible, regions, policy.edgeBits, policy.ignored, padding, spacing, offset);
    std::cout << out.top << ' ' << out.right << ' ' << out.bottom << ' ' << out.left;
    if (offset) {
      const auto shift = GSAOffsetForInsets(out);
      const auto seen = CGRectIntersection(visible, CGRectOffset(original, shift.x, shift.y));
      if (!CGRectIsEmpty(seen)) {
        std::cout << ' ' << seen.origin.x << ' ' << seen.origin.y << ' ' << seen.size.width << ' ' << seen.size.height;
      }
    }
    std::cout << '\n';
  }
}
