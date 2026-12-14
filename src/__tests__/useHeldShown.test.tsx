import { StrictMode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useHeldShown } from '../useHeldShown';

// react-test-renderer is deprecated, but it's the lightest way to run hooks in Jest here.
const consoleError = console.error;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Inputs = { enabled: boolean; available: boolean; canRelease: boolean };

describe.each([
  ['', false],
  [' under StrictMode', true],
])('useHeldShown%s', (_name, strict) => {
  let result: ReturnType<typeof useHeldShown>;
  let renderer: ReactTestRenderer | undefined;

  function Probe({ enabled, available, canRelease }: Inputs) {
    result = useHeldShown(enabled, available, canRelease);
    return null;
  }

  const render = (inputs: Inputs) =>
    act(() => {
      const probe = <Probe {...inputs} />;
      const element = strict ? <StrictMode>{probe}</StrictMode> : probe;
      if (renderer) renderer.update(element);
      else renderer = create(element);
    });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  const on = { enabled: true, available: true, canRelease: true };

  it('shows only while enabled and available, without holding', () => {
    render({ ...on, enabled: false });
    expect(result.shown).toBe(false);
    render(on);
    expect(result.shown).toBe(true);
    render({ ...on, available: false });
    expect(result.shown).toBe(false);
    render(on);
    render({ ...on, enabled: false });
    expect(result).toMatchObject({ shown: false, held: false });
  });

  it('holds when enabled turns off while it shows and it may not release yet', () => {
    render({ ...on, canRelease: false });
    render({ ...on, enabled: false, canRelease: false });
    expect(result).toMatchObject({ shown: true, held: true });
    // Still held on later renders.
    render({ ...on, enabled: false, canRelease: false });
    expect(result).toMatchObject({ shown: true, held: true });

    // Released by a later render that may release it.
    render({ ...on, enabled: false });
    expect(result).toMatchObject({ shown: false, held: false });
    // It doesn't come back while enabled stays off.
    render({ ...on, enabled: false, canRelease: false });
    expect(result.shown).toBe(false);
  });

  it('is released by release() and by losing its place', () => {
    render({ ...on, canRelease: false });
    render({ ...on, enabled: false, canRelease: false });
    expect(result.held).toBe(true);
    act(() => result.release());
    expect(result).toMatchObject({ shown: false, held: false });

    render({ ...on, canRelease: false });
    render({ ...on, enabled: false, canRelease: false });
    expect(result.held).toBe(true);
    render({ enabled: false, available: false, canRelease: false });
    expect(result).toMatchObject({ shown: false, held: false });
    // Getting its place back doesn't bring the hold back.
    render({ ...on, enabled: false, canRelease: false });
    expect(result.shown).toBe(false);
  });

  it('turning enabled back on while held ends the hold', () => {
    render({ ...on, canRelease: false });
    render({ ...on, enabled: false, canRelease: false });
    render({ ...on, canRelease: false });
    expect(result).toMatchObject({ shown: true, held: false });
    // So it holds again the next time enabled turns off.
    render({ ...on, enabled: false, canRelease: false });
    expect(result).toMatchObject({ shown: true, held: true });
  });

  it('keeps release stable', () => {
    render(on);
    const { release } = result;
    render({ ...on, enabled: false });
    expect(result.release).toBe(release);
  });
});
