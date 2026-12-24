/**
 * What the groups of a document inherit: `$extends`, and a `$ref` in place of a group or a token.
 *
 * The Resolver module orders the sets and contexts first, and the result behaves as one source, so inheritance is read
 * over the document merged, never source by source: a context that changes `button.gap` changes what `button-small`
 * inherits of it. An inherited token is kept as a whole reference to the one it comes from, which is what the format
 * makes of a group's `$ref`; so its value, and the modifiers it depends on, are found as any reference's are.
 *
 * The inherited tokens make one layer, under everything the document says. The builds lay it under the merged document
 * of an input, and the chains take it as the lowest set: one plan serves both, which is what keeps their answers alike.
 *
 * See specs.md, "Inheritance".
 */
import { isTokenName, parseReferencePath, referenceTarget } from '../core/alias-syntax.js';
import type { Check } from '../core/collection.js';
import { CircularReferenceError } from '../core/design-token.js';
import type { Entry } from './chains.js';
import { InvalidReferenceError } from './errors.js';
import { hasOwn, pointerKey } from './resolver.js';

type Rec = Record<string, any>;

export interface Inheritance {
  /** The entries with every `$ref` and `$extends` read out: a token's `$ref` is a whole reference, in its `$value`. */
  entries: Entry[];
  /**
   * The inherited tokens, and the attributes that come with them. Given the merged document of one input, a token
   * whose source has no value there has none either.
   */
  layer(doc?: Rec): Rec;
  /** The type each group states for itself, by its path, in document order. */
  stated: Map<string, string>;
  /** The groups that state another type than a group whose tokens they take. */
  mismatchedTypes: Check['mismatchedTypes'];
}

/** What comes across with a token or a group. */
const ATTRIBUTES = ['$type', '$description', '$deprecated', '$extensions'];

const isPlain = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (node: unknown, key: string): any => (isPlain(node) && hasOwn(node, key) ? node[key] : undefined);
const at = (tree: Rec, path: string): any => path.split('.').reduce<unknown>(own, tree);
const isToken = (node: unknown): boolean => own(node, '$value') !== undefined;
const join = (path: string, rel: string): string => (path && rel ? `${path}.${rel}` : path || rel);
const attributesOf = (node: unknown): Rec =>
  Object.fromEntries(ATTRIBUTES.flatMap((name) => (own(node, name) === undefined ? [] : [[name, own(node, name)]])));
/** All a token of the document's own takes of an inherited one. */
const typeOnly = ({ $type }: Rec): Rec => ($type === undefined ? {} : { $type });
/** The tokens and groups in a group: a token has none. */
const children = (node: Rec): Array<[string, Rec]> =>
  isToken(node) ? [] : Object.entries(node).filter(([key, child]) => isTokenName(key) && isPlain(child));
/** Whether a node has a token in it, at some depth: beside a `$value`, that makes it a group in one context and a token in another. */
const holdsToken = (node: Rec): boolean =>
  Object.entries(node).some(([key, child]) => isTokenName(key) && isPlain(child) && (isToken(child) || holdsToken(child)));

/** Writes `node` over what stands at `path`. The names are defined, never assigned, so `__proto__` is a name. */
function put(tree: Rec, path: string, node: Rec): void {
  let holder = tree;
  const keys = path.split('.');
  keys.forEach((key, i) => {
    const there = own(holder, key);
    const value = i === keys.length - 1 ? { ...there, ...node } : (there ?? {});
    Object.defineProperty(holder, key, { value, enumerable: true, writable: true, configurable: true });
    holder = value;
  });
}

/** Whether `path` is `group`, or in it. */
const isIn = (path: string, group: string): boolean => path === group || path.startsWith(`${group}.`);

/**
 * Reads the inheritance of a document out of its entries.
 *
 * @param merge - The resolver's own merge
 * @param stated - The types the groups state for themselves, where the entries hold others too
 * @throws {InvalidReferenceError} When a `$extends` or a `$ref` names nothing, or what it cannot be, or when a group
 *   does not extend the same group in every context
 * @throws {CircularReferenceError} When a group extends itself, through others or not, or a group that holds it
 */
export function inherit(entries: Entry[], merge: (a: Rec, b: Rec) => Rec, stated?: Map<string, string>): Inheritance {
  const structs = entries.flatMap((e) => (e.kind === 'set' ? [e.struct] : Object.values(e.contexts)));
  const defaults = entries.map((e) => (e.kind === 'set' ? e.struct : (own(e.contexts, e.default ?? '') ?? {})));
  // Every token and group some context has, and the document of the defaults, whose attributes are what is inherited.
  const written = structs.reduce((a, b) => merge(a, b), {});
  const all: Rec = structuredClone(written);
  const usual: Rec = structuredClone(defaults.reduce((a, b) => merge(a, b), {}));
  /** The type at `path` with every modifier at its default; where there is none, the one a context gives. */
  const typeAt = (path: string): string | undefined => own(at(usual, path), '$type') ?? own(at(all, path), '$type');
  const attributesAt = (path: string): Rec => attributesOf(at(usual, path) ?? at(all, path));

  /** What the group or token at `path` takes the place of, if it does: the path its `$extends` or `$ref` names. */
  const targetOf = (path: string, node: Rec): string | undefined => {
    const [by, second] = ['$extends', '$ref'].filter((key) => own(node, key) !== undefined);
    if (!by || isToken(node)) return undefined;
    if (second) throw new InvalidReferenceError(`"${path}" has a $extends and a $ref: it can take the tokens of one group.`);
    if (!path) throw new InvalidReferenceError(`A ${by} at the root of a source: only a group in it can take the tokens of another.`);
    const written: unknown = node[by];
    let names: string[] | undefined;
    if (typeof written === 'string' && written.startsWith('#/')) {
      let holder: unknown = all;
      names = written
        .slice(2)
        .split('/')
        .map((segment) => {
          const name = pointerKey(segment, isPlain(holder) ? holder : undefined);
          holder = own(holder, name);
          return name;
        });
    } else if (by === '$extends') names = referenceTarget(written)?.split('.');
    try {
      if (names!.some((name) => name.includes('.'))) throw new Error('a dot separates the names of a path');
      return parseReferencePath(names!.join('.')).join('.');
    } catch {
      throw new InvalidReferenceError(
        `"${path}": ${by} ${JSON.stringify(written)} cannot name a group or a token of this document. ` +
          `Write ${by === '$extends' ? '"{group}" or "#/group"' : '"#/group/token"'}.`,
      );
    }
  };

  const namesNothing = (path: string, node: Rec) =>
    new InvalidReferenceError(
      `"${path}": ${own(node, '$extends') !== undefined ? '$extends' : '$ref'} "${node.$extends ?? node.$ref}" names nothing in the document.`,
    );

  /** Refuses a node that is a token in some contexts and a group in others: a group would have other tokens in each. */
  const refuseMixed = (path: string) => {
    throw new InvalidReferenceError(
      `"${path}" is a token in some contexts and a group in others, and a group takes the same tokens in every context.`,
    );
  };
  /** Whether the document says something of the node at `path` in every context. */
  const always = (path: string, says: (node: unknown) => boolean): boolean =>
    entries.some((e) => (e.kind === 'set' ? [e.struct] : Object.values(e.contexts)).every((struct) => says(at(struct, path))));

  /** Each group or token that takes the place of another, and the path of that one. */
  const sites = new Map<string, string>();
  const types = new Map<string, string>();
  const find = (node: Rec, path: string): void => {
    const target = targetOf(path, node);
    if (target !== undefined) sites.set(path, target);
    const type = path && !isToken(node) ? typeAt(path) : undefined;
    if (type !== undefined) types.set(path, type);
    for (const [key, child] of children(node)) find(child, join(path, key));
  };
  find(all, '');

  /** The nearest `$type` a group above `path` has, up to the group `top` and with it; without one, up to the root. */
  const groupTypeOf = (typed: (group: string) => unknown, path: string, top?: string): string | undefined => {
    for (let group = path; group !== top && group.includes('.'); ) {
      group = group.slice(0, group.lastIndexOf('.'));
      const type = own(typed(group), '$type');
      if (type !== undefined) return type;
    }
    return undefined;
  };
  /** The type a token has where it stands: its own, that of what it refers to, or its nearest group's. */
  const typeOf = (path: string, seen: string[] = []): string | undefined => {
    const node = attributesAt(path);
    const to = referenceTarget(own(at(usual, path) ?? at(all, path), '$value'));
    const type = node.$type ?? (to !== undefined && !seen.includes(to) ? typeOf(to, [...seen, to]) : undefined);
    return type ?? groupTypeOf(attributesAt, path);
  };
  /** What a token brings with it: its attributes, and its type wherever it has that from. */
  const broughtBy = (path: string): Rec => {
    const $type = typeOf(path);
    return { ...($type === undefined ? {} : { $type }), ...attributesAt(path) };
  };

  /** What is inherited, each after what it is inherited from. */
  const inherited: Array<{ path: string; from: string; token: boolean; attributes: Rec }> = [];
  const taken = new Set<string>();
  const done = new Set<string>();
  /** What a group gives inside one that takes the place of another too, and has not yet: the inner one comes first. */
  const later = new Map<string, Array<() => void>>();
  const expand = (site: string, stack: string[]): void => {
    if (done.has(site)) return;
    const target = sites.get(site)!;
    if (site === target) throw new CircularReferenceError(`"${site}" takes the tokens of itself.`);
    if (isIn(site, target)) throw new CircularReferenceError(`"${site}" takes the tokens of "${target}", which holds it.`);
    const chain = [...stack, site];
    if (stack.includes(site)) {
      throw new CircularReferenceError(`Groups that extend each other: ${chain.slice(stack.indexOf(site)).join(' -> ')}.`);
    }
    // What the target is must be known first: what it holds, and what holds it. A token written there is known.
    if (!isToken(at(all, target)))
      for (const other of sites.keys()) if (other !== site && (isIn(target, other) || isIn(other, target))) expand(other, chain);
    done.add(site);
    takeFor(site, target);
    for (const take of later.get(site) ?? []) take();
  };
  const takeFor = (site: string, target: string): void => {
    const node = at(all, site);
    const by = own(node, '$extends') !== undefined ? '$extends' : '$ref';
    const source = at(all, target);
    if (!isPlain(source)) throw namesNothing(site, node);
    if (isToken(source)) {
      if (by === '$extends')
        throw new InvalidReferenceError(`"${site}": $extends "${node[by]}" names a token, and a group extends a group.`);
      if (holdsToken(source)) refuseMixed(target);
      for (const tree of [all, usual]) put(tree, site, { ...broughtBy(target), ...attributesOf(node), $value: `{${target}}` });
      return;
    }
    if (site.endsWith('$root')) throw new InvalidReferenceError(`"${site}": $ref "${node[by]}" names a group, and $root is a token.`);

    const inner = [...sites.keys()].filter((other) => other !== site && isIn(other, site));
    const take = (from: Rec, rel: string): void => {
      const path = join(site, rel);
      const nearer = inner.find((other) => !done.has(other) && isIn(path, other));
      if (nearer !== undefined) {
        later.set(nearer, [...(later.get(nearer) ?? []), () => take(from, rel)]);
        return;
      }
      if (isToken(from) && holdsToken(from)) refuseMixed(path);
      const here = at(all, path) ?? {};
      // A local token stands where a group would come, or a local group where a token would.
      if (isToken(from) ? children(here).length > 0 : isToken(here)) {
        const says = (node: unknown) =>
          isToken(from) ? isPlain(node) && children(node).length > 0 : isToken(node) || own(node, '$ref') !== undefined;
        // One that only says a $description, say, is neither.
        if (holdsToken(isToken(from) ? here : from) && says(at(written, path)) && !always(path, says)) refuseMixed(path);
        return;
      }
      // A nearer group gave it already.
      if (taken.has(path)) return;
      if (isToken(from)) taken.add(path);
      const origin = join(target, rel);
      // A type the heir states for its group stands: the inherited token still has its own, through the reference.
      const typed = isToken(from) && groupTypeOf((group) => at(written, group), path, site) === undefined;
      const attributes = typed ? broughtBy(origin) : attributesAt(origin);
      inherited.push({ path, from: origin, token: isToken(from), attributes });
      for (const tree of [all, usual]) {
        const local = at(tree, path) ?? {};
        const brought = isToken(local) ? typeOnly(attributes) : { ...attributes, ...(isToken(from) ? { $value: `{${origin}}` } : {}) };
        put(tree, path, merge(brought, local));
      }
      for (const [key, child] of children(from)) take(child, join(rel, key));
    };
    take(structuredClone(source), '');
  };
  // The inner groups first, so that of two groups that give one token the nearer wins.
  for (const site of [...sites.keys()].sort((a, b) => b.split('.').length - a.split('.').length)) expand(site, []);

  /** Where each group is said to extend another: by which entry, and in which of its contexts. */
  const said = new Map<string, Array<{ target: string; entry: Entry; context?: string }>>();
  const readOut = (node: Rec, path: string, entry: Entry, context?: string): Rec => {
    const target = targetOf(path, node);
    const out = Object.fromEntries(
      Object.entries(node)
        .filter(([key]) => key !== '$ref' && key !== '$extends')
        .map(([key, child]) => [
          key,
          !isToken(node) && isTokenName(key) && isPlain(child) ? readOut(child, join(path, key), entry, context) : child,
        ]),
    );
    if (target === undefined) return out;
    if (!isPlain(at(all, target))) throw namesNothing(path, node);
    if (isToken(at(all, target))) return { ...broughtBy(target), ...out, $value: `{${target}}` };
    said.set(path, [...(said.get(path) ?? []), { target, entry, context }]);
    return out;
  };
  const read = entries.map(
    (e): Entry =>
      e.kind === 'set'
        ? { ...e, struct: readOut(e.struct, '', e) }
        : { ...e, contexts: Object.fromEntries(Object.entries(e.contexts).map(([c, struct]) => [c, readOut(struct, '', e, c)])) },
  );
  for (const [path, list] of said) {
    const always = list.some(
      ({ entry }) => entry.kind === 'set' || list.filter((one) => one.entry === entry).length === Object.keys(entry.contexts).length,
    );
    if (!always || list.some(({ target }) => target !== sites.get(path))) {
      throw new InvalidReferenceError(`"${path}" does not extend the same group in every context. Say it once, in a set.`);
    }
  }

  const groups = new Map<string, typeof inherited>();
  for (const one of inherited) if (!one.token) groups.set(one.path, [...(groups.get(one.path) ?? []), one]);
  const mismatchedTypes = [...(stated ?? types)].flatMap(([path, type]) =>
    (groups.get(path) ?? [])
      .map(({ from }) => ({
        path,
        type,
        extends: from,
        extendsType: typeAt(from) ?? groupTypeOf((group) => ({ $type: typeAt(group) }), from),
      }))
      .filter((one): one is Check['mismatchedTypes'][number] => one.extendsType !== undefined && one.extendsType !== type),
  );

  // A token a set gives is the document's own: it takes nothing of the inherited one but its type.
  const given = (path: string) => read.some((e) => e.kind === 'set' && isToken(at(e.struct, path)));
  const plan = inherited.map((one) => {
    return one.token && given(one.path) ? { ...one, token: false, attributes: typeOnly(one.attributes) } : one;
  });
  return {
    entries: read,
    stated: types,
    mismatchedTypes,
    layer(doc) {
      const out: Rec = {};
      for (const { path, from, token, attributes } of plan) {
        const there = token && (!doc || isToken(at(doc, from)) || isToken(at(out, from)));
        if (token && !there && !isToken(at(doc!, path))) continue;
        // A nearer group comes before, so what it brings stands.
        const brought = there ? { ...attributes, $value: `{${from}}` } : attributes;
        if (Object.keys(brought).length) put(out, path, merge(brought, attributesOf(at(out, path))));
      }
      return out;
    },
  };
}
