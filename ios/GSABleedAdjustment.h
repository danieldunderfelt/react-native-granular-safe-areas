#pragma once

/// One horizontal field owned by ScrollEdgeBleed. Undo our previous delta only when UIKit still has the value
/// we wrote, including the predictable width change of a flexible-width scroll view during parent resizing.
struct GSABleedAdjustment {
  double written = 0;
  double delta = 0;

  double apply(double current, double adjustment, double resizedBy = 0)
  {
    const bool owned = current == written || current == written + resizedBy;
    const double original = owned ? current - delta : current;
    delta = adjustment;
    written = original + delta;
    return written;
  }
};
