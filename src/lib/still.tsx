import { cloneElement, isValidElement, memo, useRef, type ComponentType, type ReactElement } from "react";

// Two live chats share the window, and the app renders for every word either of them streams. Its chats and their boxes are
// given new objects and new closures each time that mean the same as the last ones, so a plain memo never holds. `still`
// draws one again only when what it shows changes.

const plain = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/**
 * Whether two values would draw the same. Data is compared by what is in it. A function counts as unchanged (it is called
 * through to the latest one), except inside a list, where it stays as it was given and so must be the very same.
 */
export function looksSame(a: unknown, b: unknown, listed = false): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === "function" && typeof b === "function") return !listed;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => looksSame(v, b[i], true));
  if (isValidElement(a)) return isValidElement(b) && a.type === b.type && a.key === b.key && looksSame(a.props, b.props, listed);
  if (!plain(a) || !plain(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && looksSame(a[k], b[k], listed));
}

const at = (root: unknown, path: string[]) => path.reduce<unknown>((v, k) => (isValidElement(v) ? (v.props as Record<string, unknown>)[k] : (v as Record<string, unknown> | undefined)?.[k]), root);

/** `value` with each function in its objects and elements replaced by one that calls the function there now. */
function steadied(value: unknown, path: string[], latest: { current: unknown }): unknown {
  if (typeof value === "function") return (...args: unknown[]) => (at(latest.current, path) as ((...a: unknown[]) => unknown) | undefined)?.(...args);
  const element = isValidElement(value);
  if (!element && !plain(value)) return value;
  const from = (element ? (value as ReactElement).props : value) as Record<string, unknown>;
  const changed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(from)) {
    const to = steadied(v, [...path, k], latest);
    if (to !== v) changed[k] = to;
  }
  if (!Object.keys(changed).length) return value;
  return element ? cloneElement(value as ReactElement, changed) : { ...from, ...changed };
}

/**
 * `Component`, drawn again only when what it shows changes. `asGiven` names the props that are functions read while
 * drawing (a step's test run): those are passed as they are, and a new one draws again.
 */
export function still<P extends object>(Component: ComponentType<P>, asGiven: (keyof P & string)[] = []): ComponentType<P> {
  const Drawn = memo(Component) as unknown as ComponentType<P>;
  return function Still(props: P) {
    const latest = useRef(props);
    latest.current = props;
    const shown = useRef<{ from: P; given: P } | null>(null);
    const was = shown.current?.from;
    if (!was || asGiven.some((k) => was[k] !== props[k]) || !looksSame(was, props)) {
      const given = steadied(props, [], latest) as P;
      shown.current = { from: props, given: asGiven.length ? { ...given, ...Object.fromEntries(asGiven.filter((k) => k in props).map((k) => [k, props[k]])) } : given };
    }
    return <Drawn {...shown.current!.given} />;
  };
}
