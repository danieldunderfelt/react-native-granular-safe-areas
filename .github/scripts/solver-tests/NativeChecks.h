#pragma once

#include "../../../ios/GSABleedAdjustment.h"
#include "../../../ios/GSAOwnerKey.h"
#include "../../../ios/GSAPaddingAxis.h"
#include <cassert>

static void checkNative()
{
  assert(GSAOwnerKeyValue(-1, 1) != GSAOwnerKeyValue(-1, 11));
  assert(GSAOwnerKeyValue(-1, -1) == 0);
  assert(GSAOwnerKeyValue(-1, 0) != GSAOwnerKeyValue(INT32_MAX, 0));
  assert(GSAOwnerKeyValue(45, 1) == GSAOwnerKeyValue(45, 11));

  GSABleedAdjustment x, width, content;
  assert(x.apply(7, -84) == -77);
  assert(width.apply(302, 84) == 386);
  assert(content.apply(11, -84) == -73);
  assert(x.apply(-77, -84) == -77); // repeated layout
  assert(x.apply(-77, 0) == 7);
  assert(width.apply(406, 0, 20) == 322); // autoresized by parent
  assert(content.apply(-73, 0) == 11);
  assert(content.apply(20, -84) == -64);
  assert(content.apply(42, 0) == 42); // external change survives detach
  assert(width.apply(400, 84) == 484);
  assert(width.apply(450, 0) == 450);

  GSAPaddingAxis axis;
  assert(!axis.update(100, 144, 0, 0, 0.5));
  for (int step : {5, 12, 14, 12, 12}) {
    assert(axis.update(100, 144 + step, 0, step, 0.5));
  }
  assert(!axis.update(110, 166, 0, 12, 0.5)); // external motion
  assert(axis.update(106, 166, 4, 12, 0.5)); // leading edge
  assert(!axis.update(102, 166, 4, 16, 0.5)); // grows away from obstacle
  axis = {};
  assert(!axis.update(102, 166, 4, 16, 0.5));
}
