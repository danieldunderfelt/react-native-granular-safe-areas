#pragma once

#include <cstdint>

/// UIKit bars have shared positive ids. JS ids start at -1 in each runtime, so qualify them with the surface.
/// 0 means no registration, including the interval before the Fabric emitter identifies a JS owner's surface.
static inline uint64_t GSAOwnerKeyValue(int32_t owner, int32_t surface)
{
  if (owner >= 0) {
    return owner;
  }
  return surface < 0 ? 0 : (static_cast<uint64_t>(surface) << 32) | static_cast<uint32_t>(owner);
}
