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

/** The functions handed on, one for each place in the props that holds one, for as long as the wrapper lives. */
type Wrappers = Map<string, (...args: unknown[]) => unknown>;

const sameAll = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && Object.is(a[k], b[k]));
};

/**
 * `value` with each function in its objects and elements replaced by the one for its place, which calls the function there
 * now. An object, element or list whose parts all come to what they were last time (`was`) is the one from last time: a
 * memoised child given it isn't drawn again.
 */
function steadied(value: unknown, was: unknown, path: string[], wrappers: Wrappers, latest: { current: unknown }): unknown {
  if (typeof value === "function") {
    const place = path.join("\u0000");
    let wrapper = wrappers.get(place);
    if (!wrapper) wrappers.set(place, (wrapper = (...args: unknown[]) => (at(latest.current, path) as ((...a: unknown[]) => unknown) | undefined)?.(...args)));
    return wrapper;
  }
  // A list is passed on as it is (a function in one isn't replaced, see looksSame).
  if (Array.isArray(value)) return Array.isArray(was) && was.length === value.length && value.every((v, i) => Object.is(v, was[i])) ? was : value;
  const element = isValidElement(value);
  if (!element && !plain(value)) return value;
  const from = (element ? (value as ReactElement).props : value) as Record<string, unknown>;
  const same = element ? isValidElement(was) && was.type === (value as ReactElement).type && was.key === (value as ReactElement).key : plain(was);
  const before = same ? ((element ? (was as ReactElement).props : was) as Record<string, unknown>) : undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(from)) out[k] = steadied(v, before?.[k], [...path, k], wrappers, latest);
  if (before && sameAll(out, before)) return was;
  if (sameAll(out, from)) return value;
  return element ? cloneElement(value as ReactElement, out) : out;
}

/**
 * `Component` drawn again only when what it is given looks different, though the app above made new closures and new
 * objects holding them. What it calls is always the latest. `asGiven`: props passed on untouched, a new one of which is a
 * change (a function read while drawing).
 */
export function still<P extends object>(Component: ComponentType<P>, asGiven: (keyof P & string)[] = []): ComponentType<P> {
  const Drawn = memo(Component) as unknown as ComponentType<P>;
  return function Still(props: P) {
    const latest = useRef(props);
    latest.current = props;
    const wrappers = useRef<Wrappers>(new Map());
    const shown = useRef<{ from: P; given: P } | null>(null);
    const was = shown.current?.from;
    if (!was || asGiven.some((k) => was[k] !== props[k]) || !looksSame(was, props)) {
      const given = steadied(props, shown.current?.given, [], wrappers.current, latest) as P;
      shown.current = { from: props, given: asGiven.length ? { ...given, ...Object.fromEntries(asGiven.filter((k) => k in props).map((k) => [k, props[k]])) } : given };
    }
    return <Drawn {...shown.current!.given} />;
  };
}
