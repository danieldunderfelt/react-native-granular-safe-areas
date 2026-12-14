import type { HostInstance } from 'react-native';
import type { Rect } from './types';
import { intersection, translate } from './rect';

// Only DOM hosts have these APIs. Keep lib.dom out of the package's type requirements.
type Style = {
  display: string;
  opacity: string;
  visibility: string;
  overflowX: string;
  overflowY: string;
};
type Element = {
  parentElement: Element | null;
  getBoundingClientRect(): Rect;
  ownerDocument: {
    defaultView: {
      getComputedStyle(node: Element): Style;
      MutationObserver?: new (callback: () => void) => {
        observe(
          node: Element,
          options: { attributes: true; attributeFilter: string[] }
        ): void;
        disconnect(): void;
      };
    } | null;
  };
};

function domElement(node: HostInstance | null) {
  const element = node as unknown as Element | null;
  return element?.ownerDocument?.defaultView ? element : null;
}

export function observeAccessory(
  node: HostInstance | null,
  measure: () => void
) {
  const element = domElement(node);
  const Observer = element?.ownerDocument.defaultView?.MutationObserver;
  if (!Observer) return undefined;
  const observer = new Observer(measure);
  for (
    let target: Element | null = element;
    target;
    target = target.parentElement
  ) {
    observer.observe(target, {
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden'],
    });
  }
  return () => observer.disconnect();
}

/** The part of an accessory actually drawn within the scope and clipping parents. */
export function visibleAccessory(
  node: HostInstance | null,
  frame: Rect,
  provider: Rect
): Rect | null {
  const element = domElement(node);
  const view = element?.ownerDocument.defaultView;
  if (!element || !view) return frame;
  let visible = intersection(
    translate(frame, provider.x, provider.y),
    provider
  );
  for (
    let target: Element | null = element;
    target && visible;
    target = target.parentElement
  ) {
    const style = view.getComputedStyle(target);
    if (
      style.display === 'none' ||
      style.opacity === '0' ||
      (target === element && style.visibility === 'hidden')
    )
      return null;
    if (target === element) continue;
    const clipX = style.overflowX && style.overflowX !== 'visible';
    const clipY = style.overflowY && style.overflowY !== 'visible';
    if (!clipX && !clipY) continue;
    const bounds = target.getBoundingClientRect();
    visible = intersection(visible, {
      x: clipX ? bounds.x : visible.x,
      width: clipX ? bounds.width : visible.width,
      y: clipY ? bounds.y : visible.y,
      height: clipY ? bounds.height : visible.height,
    });
  }
  return visible && translate(visible, -provider.x, -provider.y);
}
