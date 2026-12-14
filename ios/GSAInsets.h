#pragma once

#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#if __has_include(<UIKit/UIKit.h>)
#import <UIKit/UIKit.h>
#endif
#include <vector>

// UIEdgeInsets comes from UIKit in the view, or from the CoreGraphics test driver on macOS.
namespace {
/// An obstacle or a raw coverage frame in the provider’s coordinates.
struct GSARegion {
  CGRect frame;
  /// The edge the region hugs: 0 for none (a floating region), then 1 top, 2 right, 3 bottom, 4 left.
  int edge;
  /// For a corner region (an iPad window's controls), the other edge it hugs, coded the same way; 0 otherwise.
  int side;
  /// The view that draws it (a bar, an accessory, the vertical bar back button), or 0 for system UI.
  NSInteger owner;
  /// A whole inset band.
  bool band;
  /// Whether it's drawn on top of this view, so it can cover it. System UI always is; app UI only when its view is
  /// drawn on top of this one. Worked out when the view is laid out.
  bool covers;
};

/// Edge bits, as in the `edges` prop (plus bit 16 for `avoidScrollingEdges`).
enum : int { GSATop = 1, GSARight = 2, GSABottom = 4, GSALeft = 8, GSAAvoidScrollingEdges = 16 };
/// Scroll axes.
enum : int { GSAVertical = 1, GSAHorizontal = 2 };
} // namespace

static constexpr CGFloat GSAClearTolerance = 0.01;

/// The translation that moves a view in by `insets` in offset mode.
static CGPoint GSAOffsetForInsets(UIEdgeInsets insets)
{
  return CGPointMake(insets.left - insets.right, insets.top - insets.bottom);
}

struct GSAScrollPolicy {
  bool useRegions;
  int edgeBits;
  int ignored;
};

static GSAScrollPolicy GSAApplyScrollPolicy(
    CGRect &rect, CGRect visible, int axes, int edges, bool dynamic, bool granular)
{
  // A position along a scroll axis isn't fixed, so a view that doesn't follow it has to avoid whole bands, measured
  // as if it covered all of the scroll view it can be seen in. Regions on the edges it scrolls towards are the scroll
  // view's content inset's, unless `avoidScrollingEdges` is set or a dynamic view only asks for edges on that axis.
  const bool useRegions = dynamic || (granular && axes == 0);
  const int edgeBits = edges & (GSATop | GSARight | GSABottom | GSALeft);
  const bool avoidScrolling = (edges & GSAAvoidScrollingEdges) != 0;
  int ignored = 0;
  if ((axes & GSAVertical) != 0) {
    const int axisBits = GSATop | GSABottom;
    if (!avoidScrolling && !(dynamic && edgeBits != 0 && (edgeBits & ~axisBits) == 0)) {
      ignored |= axisBits;
    }
    if (!dynamic) {
      rect.origin.y = CGRectGetMinY(visible);
      rect.size.height = CGRectGetHeight(visible);
    }
  }
  if ((axes & GSAHorizontal) != 0) {
    const int axisBits = GSALeft | GSARight;
    if (!avoidScrolling && !(dynamic && edgeBits != 0 && (edgeBits & ~axisBits) == 0)) {
      ignored |= axisBits;
    }
    if (!dynamic) {
      rect.origin.x = CGRectGetMinX(visible);
      rect.size.width = CGRectGetWidth(visible);
    }
  }
  return {useRegions, edgeBits, ignored};
}

/// A fold can be a line crossing the view.
static bool GSAOverlaps(CGRect a, CGRect b, CGFloat tolerance = 0)
{
  return CGRectGetMinX(a) < CGRectGetMaxX(b) - tolerance && CGRectGetMaxX(a) > CGRectGetMinX(b) + tolerance &&
      CGRectGetMinY(a) < CGRectGetMaxY(b) - tolerance && CGRectGetMaxY(a) > CGRectGetMinY(b) + tolerance;
}

/// How far each edge of `element` has to move in to clear the regions that cover it and that it overlaps.
/// `computeElementInsets` in elementInsets.ts; keep the two in step. Regions hugging an edge in `ignored` (a scrolling
/// edge) are skipped.
///
/// Evaluated in two passes: edge-hugging and corner regions first, then floating/fold regions (`edge == 0`) against
/// the remaining inner box so a fold chooses the wider usable half after subtracting side/vertical insets and respects
/// fold axis constraints (`side == 1`: vertical axis only, `side == 2`: horizontal axis only).
static UIEdgeInsets GSAPaddingInsets(
    CGRect element,
    CGRect visible,
    const std::vector<GSARegion> &regions,
    int edges,
    int ignored,
    UIEdgeInsets paddings,
    CGFloat spacing)
{
  UIEdgeInsets out = UIEdgeInsetsZero;
  // Only the part that can be seen counts: an element out of view has no insets, and every inset stays bounded.
  const CGFloat x = MAX(CGRectGetMinX(element), CGRectGetMinX(visible));
  const CGFloat y = MAX(CGRectGetMinY(element), CGRectGetMinY(visible));
  const CGFloat maxX = MIN(CGRectGetMaxX(element), CGRectGetMaxX(visible));
  const CGFloat maxY = MIN(CGRectGetMaxY(element), CGRectGetMaxY(visible));
  if (maxX <= x || maxY <= y) {
    return out;
  }
  const CGFloat clearTolerance = GSAClearTolerance;
  bool hasFloating = false;
  for (const auto &region : regions) {
    if (!region.covers) {
      continue;
    }
    if (region.edge == 0) {
      hasFloating = true;
      continue;
    }
    if ((ignored & (1 << (region.edge - 1))) != 0) {
      continue;
    }
    const CGRect f = region.frame;
    if (!(x < CGRectGetMaxX(f) && CGRectGetMinX(f) < maxX && y < CGRectGetMaxY(f) && CGRectGetMinY(f) < maxY)) {
      continue;
    }
    // Top, right, bottom, left.
    const CGFloat need[4] = {
        CGRectGetMaxY(f) - y, maxX - CGRectGetMinX(f), maxY - CGRectGetMinY(f), CGRectGetMaxX(f) - x};
    int edge = region.edge;
    const bool sideAllowed = region.side != 0 && (edges & (1 << (region.side - 1))) != 0 &&
        (ignored & (1 << (region.side - 1))) == 0;
    if (sideAllowed) {
      // A corner region (an iPad window's controls, or the iPhone Duo's top-corner status cluster): away from its
      // edge when the element's own padding or position already clears the unexpanded region there, or when moving
      // away from its edge takes at most half of the element's size along that axis; otherwise away from its side,
      // past them, the way a toolbar's items move over. `cornerExit` in viewGeometry.ts.
      bool cleared = false;
      switch (edge - 1) {
        case 0:
          cleared = MAX(y, CGRectGetMinY(element) + MAX(0.0, paddings.top)) >=
              CGRectGetMaxY(f) - spacing - clearTolerance;
          break;
        case 1:
          cleared = MIN(maxX, CGRectGetMaxX(element) - MAX(0.0, paddings.right)) <=
              CGRectGetMinX(f) + spacing + clearTolerance;
          break;
        case 2:
          cleared = MIN(maxY, CGRectGetMaxY(element) - MAX(0.0, paddings.bottom)) <=
              CGRectGetMinY(f) + spacing + clearTolerance;
          break;
        case 3:
          cleared = MAX(x, CGRectGetMinX(element) + MAX(0.0, paddings.left)) >=
              CGRectGetMaxX(f) - spacing - clearTolerance;
          break;
        default:
          break;
      }
      const CGFloat size = (edge == 1 || edge == 3) ? maxY - y : maxX - x;
      const bool away = cleared || ((edges & (1 << (edge - 1))) != 0 && need[edge - 1] <= size / 2);
      if (!away) {
        edge = region.side;
      }
    }
    if (edge > 0 && (edges & (1 << (edge - 1))) != 0) {
      switch (edge - 1) {
        case 0:
          out.top = MAX(out.top, need[0]);
          break;
        case 1:
          out.right = MAX(out.right, need[1]);
          break;
        case 2:
          out.bottom = MAX(out.bottom, need[2]);
          break;
        case 3:
          out.left = MAX(out.left, need[3]);
          break;
        default:
          break;
      }
    }
  }
  if (!hasFloating) {
    return out;
  }
  for (const auto &region : regions) {
    if (!region.covers || region.edge != 0) {
      continue;
    }
    const CGFloat ix = x + out.left;
    const CGFloat iy = y + out.top;
    const CGFloat imaxX = maxX - out.right;
    const CGFloat imaxY = maxY - out.bottom;
    if (imaxX <= ix || imaxY <= iy) {
      break;
    }
    const CGRect f = region.frame;
    if (!(ix < CGRectGetMaxX(f) && CGRectGetMinX(f) < imaxX && iy < CGRectGetMaxY(f) && CGRectGetMinY(f) < imaxY)) {
      continue;
    }
    const CGFloat need[4] = {
        CGRectGetMaxY(f) - y, maxX - CGRectGetMinX(f), maxY - CGRectGetMinY(f), CGRectGetMaxX(f) - x};
    const CGFloat innerNeed[4] = {
        CGRectGetMaxY(f) - iy, imaxX - CGRectGetMinX(f), imaxY - CGRectGetMinY(f), CGRectGetMaxX(f) - ix};
    // `side == 1`: vertical axis only (horizontal fold); `side == 2`: horizontal axis only (vertical fold);
    // `side == 0`: any edge.
    const int allowedAxis = region.side == 1 ? (GSATop | GSABottom)
                          : region.side == 2 ? (GSALeft | GSARight)
                                             : (GSATop | GSARight | GSABottom | GSALeft);
    const int candidateBits = edges & allowedAxis & ~ignored;
    int best = -1;
    for (int index = 0; index < 4; index++) {
      // A centered vertical fold prefers the physical left inset, including in RTL.
      const int i = region.side == 2 ? 3 - index : index;
      if ((candidateBits & (1 << i)) == 0) {
        continue;
      }
      if (best < 0 || innerNeed[i] < innerNeed[best] - clearTolerance) {
        best = i;
      }
    }
    switch (best) {
      case 0:
        out.top = MAX(out.top, need[0]);
        break;
      case 1:
        out.right = MAX(out.right, need[1]);
        break;
      case 2:
        out.bottom = MAX(out.bottom, need[2]);
        break;
      case 3:
        out.left = MAX(out.left, need[3]);
        break;
      default:
        break;
    }
  }
  return out;
}

/// Like computeElementOffset in JS, keep the visible intersection for contact and use the actual moving edges
/// for displacement. A static view in a scroller already has the swept viewport as its scrolling extent.
static UIEdgeInsets GSAInsetsForElement(
    CGRect element,
    CGRect visible,
    const std::vector<GSARegion> &regions,
    int edges,
    int ignored,
    UIEdgeInsets paddings,
    CGFloat spacing,
    bool offsetMode)
{
  const auto initial = GSAPaddingInsets(element, visible, regions, edges, ignored, paddings, spacing);
  if (!offsetMode || !(initial.left || initial.right || initial.top || initial.bottom)) {
    return initial;
  }

  const auto exits = [&](const GSARegion &region) {
    if (!region.covers || !GSAOverlaps(region.frame, visible)) {
      return 0;
    }
    int mask = edges & ~ignored;
    if (region.edge == 0) {
      if (region.side == 1) mask &= GSATop | GSABottom;
      if (region.side == 2) mask &= GSALeft | GSARight;
    } else {
      const int primary = 1 << (region.edge - 1);
      if (primary & ignored) return 0;
      mask &= primary | (region.side ? 1 << (region.side - 1) : 0);
    }
    return mask;
  };
  const auto offset = [](CGFloat dx, CGFloat dy) -> UIEdgeInsets {
    return {MAX(0., dy), MAX(0., dx), MAX(0., -dy), MAX(0., -dx)};
  };
  const auto clears = [&](CGFloat dx, CGFloat dy) {
    const CGRect moved = CGRectOffset(element, dx, dy);
    for (const auto &region : regions) {
      if (exits(region) && GSAOverlaps(moved, region.frame, GSAClearTolerance)) return false;
    }
    return true;
  };

  const CGFloat x = CGRectGetMinX(element), y = CGRectGetMinY(element);
  const CGFloat right = CGRectGetMaxX(element), bottom = CGRectGetMaxY(element);
  const CGFloat vx = CGRectGetMinX(visible), vy = CGRectGetMinY(visible);
  const CGFloat vr = CGRectGetMaxX(visible), vb = CGRectGetMaxY(visible);
  const auto keepsExtent = [&](CGFloat dx, CGFloat dy) {
    return x + dx >= MIN(x, vx) - GSAClearTolerance && right + dx <= MAX(right, vr) + GSAClearTolerance &&
        y + dy >= MIN(y, vy) - GSAClearTolerance && bottom + dy <= MAX(bottom, vb) + GSAClearTolerance;
  };
  int allowed = 0, contacts = 0;
  for (const auto &region : regions) {
    const int mask = exits(region);
    allowed |= mask;
    if (mask && GSAOverlaps(element, region.frame)) contacts++;
  }
  if (contacts == 1 || (allowed & (allowed - 1)) == 0) {
    const CGFloat dx = initial.left ? initial.left + MAX(0., vx - x)
                       : initial.right ? -initial.right - MAX(0., right - vr) : 0;
    const CGFloat dy = initial.top ? initial.top + MAX(0., vy - y)
                       : initial.bottom ? -initial.bottom - MAX(0., bottom - vb) : 0;
    if (keepsExtent(dx, dy) && clears(dx, dy)) return offset(dx, dy);
  }

  // A shortest clear displacement on each axis is either zero or flush with an obstacle. Consider the
  // boundaries of all active regions, even those missed at the original position.
  std::vector<CGFloat> xs{0}, ys{0};
  for (const auto &region : regions) {
    if (!exits(region)) continue;
    const auto f = region.frame;
    if ((allowed & GSALeft) && CGRectGetMaxX(f) > x) xs.push_back(CGRectGetMaxX(f) - x);
    if ((allowed & GSARight) && CGRectGetMinX(f) < right) xs.push_back(CGRectGetMinX(f) - right);
    if ((allowed & GSATop) && CGRectGetMaxY(f) > y) ys.push_back(CGRectGetMaxY(f) - y);
    if ((allowed & GSABottom) && CGRectGetMinY(f) < bottom) ys.push_back(CGRectGetMinY(f) - bottom);
  }
  CGFloat bestX = 0, bestY = 0, bestDistance = INFINITY;
  bool bestKeeps = false;
  for (const CGFloat dx : xs) {
    if (x + dx >= vr || right + dx <= vx) continue;
    for (const CGFloat dy : ys) {
      if ((!dx && !dy) || y + dy >= vb || bottom + dy <= vy) continue;
      const bool keeps = keepsExtent(dx, dy);
      if (!keeps && bestKeeps) continue;
      const CGFloat distance = round(hypot(dx, dy) / GSAClearTolerance);
      if (keeps == bestKeeps && (distance > bestDistance ||
          (distance == bestDistance && (dy < bestY || (dy == bestY && dx <= bestX))))) continue;
      if (!clears(dx, dy)) continue;
      bestX = dx;
      bestY = dy;
      bestDistance = distance;
      bestKeeps = keeps;
    }
  }
  return isfinite(bestDistance) ? offset(bestX, bestY) : initial;
}

/// The bands (and other regions) a view that avoids whole bands has to avoid: a band only counts when something in it
/// that covers the view reaches where the view can be seen. `safeAreaViewInsets` in viewGeometry.ts; keep in step.
static std::vector<GSARegion> GSABandsThatCover(
    const std::vector<GSARegion> &bands,
    const std::vector<GSARegion> &coverage,
    CGRect visible,
    CGFloat spacing)
{
  std::vector<GSARegion> covering;
  covering.reserve(bands.size());
  for (const auto &band : bands) {
    if (!band.covers) {
      continue;
    }
    bool reaches = !band.band;
    // The obstacle includes clearance. Visibility and containment use the original, unfiltered frames.
    const CGRect original = CGRectInset(band.frame, spacing - 0.5, spacing - 0.5);
    for (const auto &region : coverage) {
      if (reaches) {
        break;
      }
      // Without a breakdown, the band itself is in the list: the system draws it, on top of everything.
      reaches = region.covers && GSAOverlaps(region.frame, visible) && CGRectContainsRect(original, region.frame);
    }
    if (reaches) {
      covering.push_back(band);
    }
  }
  return covering;
}
