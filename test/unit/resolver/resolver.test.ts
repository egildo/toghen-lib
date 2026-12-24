/**
 * Unit tests for the W3C Design Tokens Resolver Module.
 *
 * Covers:
 *  - Document construction validation
 *  - Input validation (§6.1)
 *  - Ordering / token merging (§6.2)
 *  - $ref resolution (§4.2)
 *  - Error cases for all MUST / MUST NOT rules
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Resolver } from '../../../src/resolver/resolver.js';
import { load } from '../../../src/resolver/load.js';
import { ResolverValidationError, InvalidInputError, InvalidReferenceError } from '../../../src/resolver/errors.js';
import type { ResolverDocument } from '../../../src/resolver/types.js';

// The W3C structured shapes, as the format writes them: a colour as { colorSpace, components }, a dimension as
// { value, unit }. Plain strings alone once hid a serialisation bug.
const srgb = (r: number, g: number, b: number) => ({ colorSpace: 'srgb', components: [r, g, b] });
const px = (value: number) => ({ value, unit: 'px' });

// ---------------------------------------------------------------------------
// Fixtures / helpers
// ---------------------------------------------------------------------------

/** Minimal valid document with no sets or modifiers. */
const minimalDoc = (): ResolverDocument => ({
  version: '2025-11-01',
  resolutionOrder: [],
});

/** Document with one set referenced in resolutionOrder. */
const singleSetDoc = (): ResolverDocument => ({
  version: '2025-11-01',
  sets: {
    base: {
      sources: [
        {
          colors: {
            primary: { $value: srgb(0, 0, 1), $type: 'color' },
          },
        },
      ],
    },
  },
  resolutionOrder: [{ $ref: '#/sets/base' }],
});

/** Document with a theme modifier (light/dark). */
const themeDoc = (): ResolverDocument => ({
  version: '2025-11-01',
  sets: {
    base: {
      sources: [
        {
          colors: {
            primary: { $value: srgb(0, 0, 1), $type: 'color' },
          },
        },
      ],
    },
  },
  modifiers: {
    theme: {
      contexts: {
        light: [{ colors: { background: { $value: srgb(1, 1, 1), $type: 'color' } } }],
        dark: [{ colors: { background: { $value: srgb(0, 0, 0), $type: 'color' } } }],
      },
      default: 'light',
    },
  },
  resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }],
});

// ---------------------------------------------------------------------------
// 1. Document construction / validation
// ---------------------------------------------------------------------------

describe('Resolver — document validation', () => {
  it('accepts a minimal valid document', () => {
    assert.doesNotThrow(() => new Resolver(minimalDoc()));
  });

  it('throws ResolverValidationError when version is missing', () => {
    assert.throws(
      () => new Resolver({ version: '', resolutionOrder: [] }),
      (e: unknown) => {
        assert.ok(e instanceof ResolverValidationError);
        assert.match(e.message, /version/i);
        return true;
      },
    );
  });

  it('throws ResolverValidationError when version is wrong', () => {
    assert.throws(
      () => new Resolver({ version: '2024-01-01', resolutionOrder: [] }),
      (e: unknown) => {
        assert.ok(e instanceof ResolverValidationError);
        assert.match(e.message, /"2025-11-01" or "2025\.10", got "2024-01-01"/);
        return true;
      },
    );
  });

  it('takes both spellings of the version the standard has, and no third', () => {
    for (const version of ['2025-11-01', '2025.10']) assert.doesNotThrow(() => new Resolver({ version, resolutionOrder: [] }), version);
    assert.throws(() => new Resolver({ version: '2025-10-01', resolutionOrder: [] }), ResolverValidationError);
  });

  it('refuses two contexts, or two modifiers, that differ only in case, and names both', () => {
    const made = (modifiers: object, ...order: object[]) =>
      new Resolver({ version: '2025-11-01', modifiers, resolutionOrder: order } as ResolverDocument);
    const contexts = { a: [], b: [] };
    assert.throws(() => made({ theme: { contexts: { light: [], dark: [], Dark: [] } } }), {
      name: 'ResolverValidationError',
      message: /Modifier "theme" has the contexts "dark" and "Dark"/,
    });
    assert.throws(() => made({ theme: { contexts }, Theme: { contexts } }), {
      name: 'ResolverValidationError',
      message: /the modifiers "theme" and "Theme"/,
    });
    assert.throws(
      () => made({ theme: { contexts } }, { $ref: '#/modifiers/theme' }, { type: 'modifier', name: 'THEME', contexts }),
      /the modifiers "theme" and "THEME"/,
    );
    assert.throws(
      () => made({ theme: { contexts } }, { $ref: '#/modifiers/theme', contexts: { a: [], A: [] } }),
      /Modifier "theme" has the contexts "a" and "A"/,
    );
  });

  it('throws ResolverValidationError when resolutionOrder is missing', () => {
    assert.throws(
      () => new Resolver({ version: '2025-11-01' } as any),
      (e: unknown) => {
        assert.ok(e instanceof ResolverValidationError);
        assert.match(e.message, /resolutionOrder/i);
        return true;
      },
    );
  });

  it('throws ResolverValidationError for modifier with 0 contexts', () => {
    assert.throws(
      () =>
        new Resolver({
          version: '2025-11-01',
          modifiers: {
            empty: { contexts: {} },
          },
          resolutionOrder: [],
        }),
      (e: unknown) => {
        assert.ok(e instanceof ResolverValidationError);
        assert.match(e.message, /empty/);
        return true;
      },
    );
  });

  it('throws ResolverValidationError for modifier with exactly 1 context', () => {
    assert.throws(
      () =>
        new Resolver({
          version: '2025-11-01',
          modifiers: {
            singleCtx: {
              contexts: {
                light: [{ colors: { bg: { $value: srgb(1, 1, 1), $type: 'color' } } }],
              },
            },
          },
          resolutionOrder: [],
        }),
      (e: unknown) => {
        assert.ok(e instanceof ResolverValidationError);
        assert.match(e.message, /singleCtx/);
        return true;
      },
    );
  });

  it('throws ResolverValidationError when modifier default is not a valid context', () => {
    assert.throws(
      () =>
        new Resolver({
          version: '2025-11-01',
          modifiers: {
            theme: {
              contexts: {
                light: [],
                dark: [],
              },
              default: 'high-contrast', // not in contexts
            },
          },
          resolutionOrder: [],
        }),
      (e: unknown) => {
        assert.ok(e instanceof ResolverValidationError);
        assert.match(e.message, /high-contrast/);
        return true;
      },
    );
  });

  it('refuses a default that only every object has', () => {
    const modifiers = { theme: { default: 'constructor', contexts: { light: [], dark: [] } } };
    assert.throws(
      () => new Resolver({ version: '2025-11-01', modifiers, resolutionOrder: [] }),
      /Modifier "theme" declares default "constructor" which is not a valid context\. Valid contexts: light, dark\./,
    );
  });

  it('throws ResolverValidationError for inline resolutionOrder item missing "name"', () => {
    assert.throws(
      () =>
        new Resolver({
          version: '2025-11-01',
          resolutionOrder: [
            // Missing 'name'
            { type: 'set', sources: [] } as any,
          ],
        }),
      (e: unknown) => {
        assert.ok(e instanceof ResolverValidationError);
        assert.match(e.message, /name/i);
        return true;
      },
    );
  });

  it('throws ResolverValidationError for inline resolutionOrder item missing "type"', () => {
    assert.throws(
      () =>
        new Resolver({
          version: '2025-11-01',
          resolutionOrder: [{ name: 'mySet', sources: [] } as any],
        }),
      (e: unknown) => {
        assert.ok(e instanceof ResolverValidationError);
        assert.match(e.message, /type/i);
        return true;
      },
    );
  });

  it('throws ResolverValidationError for duplicate names in resolutionOrder', () => {
    assert.throws(
      () =>
        new Resolver({
          version: '2025-11-01',
          resolutionOrder: [
            { name: 'base', type: 'set', sources: [] },
            { name: 'base', type: 'set', sources: [] },
          ],
        }),
      (e: unknown) => {
        assert.ok(e instanceof ResolverValidationError);
        assert.match(e.message, /Duplicate name "base"/);
        return true;
      },
    );
  });

  describe('a name counts whether inline or by $ref', () => {
    const contexts = { a: [], b: [] };
    const rejects = (resolutionOrder: ResolverDocument['resolutionOrder'], name: string) =>
      assert.throws(
        () =>
          new Resolver({
            version: '2025-11-01',
            sets: { base: { sources: [] } },
            modifiers: { mode: { contexts, default: 'a' } },
            resolutionOrder,
          }),
        (e: unknown) => e instanceof ResolverValidationError && e.message.includes(`Duplicate name "${name}"`),
      );

    it('rejects a modifier listed twice by $ref', () => {
      rejects([{ $ref: '#/modifiers/mode' }, { $ref: '#/modifiers/mode' }], 'mode');
    });

    it('rejects a set listed twice by $ref', () => {
      rejects([{ $ref: '#/sets/base' }, { $ref: '#/sets/base' }], 'base');
    });

    it('rejects an inline item and a $ref with the same name', () => {
      rejects([{ name: 'base', type: 'set', sources: [] }, { $ref: '#/sets/base' }], 'base');
      rejects([{ $ref: '#/modifiers/mode' }, { name: 'mode', type: 'modifier', contexts, default: 'a' }], 'mode');
    });
  });
});

// ---------------------------------------------------------------------------
// 2. Input validation (§6.1)
// ---------------------------------------------------------------------------

describe('Resolver — input validation', () => {
  it('accepts empty input when no modifiers are declared', () => {
    const resolver = new Resolver(singleSetDoc());
    assert.doesNotThrow(() => resolver.resolve({}));
  });

  it('accepts valid input for a theme modifier', () => {
    const resolver = new Resolver(themeDoc());
    assert.doesNotThrow(() => resolver.resolve({ theme: 'dark' }));
  });

  it('is case-insensitive for input keys and values', () => {
    const resolver = new Resolver(themeDoc());
    // Both "Theme"/"DARK" and "theme"/"dark" should work
    assert.doesNotThrow(() => resolver.resolve({ Theme: 'DARK' }));
  });

  it('throws InvalidInputError for an unknown modifier key in input', () => {
    const resolver = new Resolver(themeDoc());
    assert.throws(
      () => resolver.resolve({ unknown: 'dark' }),
      (e: unknown) => {
        assert.ok(e instanceof InvalidInputError);
        assert.match(e.message, /unknown/i);
        return true;
      },
    );
  });

  it('throws InvalidInputError when input value is not a string', () => {
    const resolver = new Resolver(themeDoc());
    assert.throws(
      () => resolver.resolve({ theme: true as any }),
      (e: unknown) => {
        assert.ok(e instanceof InvalidInputError);
        assert.match(e.message, /string/i);
        return true;
      },
    );
  });

  it('throws InvalidInputError for any key when the document has no modifiers', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: { s: { sources: [{ gap: { $type: 'dimension', $value: px(1) } }] } },
      resolutionOrder: [{ $ref: '#/sets/s' }],
    });
    const input = { theme: 'dark' };
    for (const ask of [() => resolver.resolve(input), () => resolver.valueAt('gap', input), () => resolver.getModeName(input)]) {
      assert.throws(ask, { name: 'InvalidInputError', message: 'Input key "theme" does not correspond to any declared modifier.' });
    }
    assert.deepEqual(resolver.valueAt('gap', {}), px(1));
  });

  it('throws InvalidInputError for an invalid context value', () => {
    const resolver = new Resolver(themeDoc());
    assert.throws(
      () => resolver.resolve({ theme: 'high-contrast' }),
      (e: unknown) => {
        assert.ok(e instanceof InvalidInputError);
        assert.match(e.message, /high-contrast/i);
        return true;
      },
    );
  });

  it('throws InvalidInputError when a required modifier (no default) has no input', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      modifiers: {
        size: {
          contexts: {
            small: [],
            large: [],
          },
          // No default
        },
      },
      resolutionOrder: [{ $ref: '#/modifiers/size' }],
    });

    assert.throws(
      () => resolver.resolve({}),
      (e: unknown) => {
        assert.ok(e instanceof InvalidInputError);
        assert.match(e.message, /size/i);
        return true;
      },
    );
  });

  it('uses modifier default when no input is provided for that modifier', () => {
    const resolver = new Resolver(themeDoc());
    // theme has default: 'light' — should work with empty input
    assert.doesNotThrow(() => resolver.resolve({}));
  });
});

// ---------------------------------------------------------------------------
// 3. Ordering / token merging (§6.2)
// ---------------------------------------------------------------------------

describe('Resolver — ordering and merging', () => {
  it('returns an empty object for an empty resolutionOrder', () => {
    const resolver = new Resolver(minimalDoc());
    const result = resolver.resolve();
    assert.deepEqual(result, {});
  });

  it('returns tokens from a single set', () => {
    const resolver = new Resolver(singleSetDoc());
    const result = resolver.resolve();

    assert.deepEqual(result.colors.primary.$value, srgb(0, 0, 1));
    assert.equal(result.colors.primary.$type, 'color');
  });

  it('later sources override earlier ones within a set', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: {
        base: {
          sources: [
            { colors: { primary: { $value: srgb(0, 0, 1), $type: 'color' } } },
            { colors: { primary: { $value: srgb(1, 0, 0), $type: 'color' } } }, // override
          ],
        },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }],
    });
    const result = resolver.resolve();
    assert.deepEqual(result.colors.primary.$value, srgb(1, 0, 0));
  });

  it('later sets override earlier sets in resolutionOrder', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: {
        base: { sources: [{ colors: { bg: { $value: srgb(1, 1, 1), $type: 'color' } } }] },
        override: { sources: [{ colors: { bg: { $value: srgb(0, 0, 0), $type: 'color' } } }] },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/sets/override' }],
    });
    const result = resolver.resolve();
    assert.deepEqual(result.colors.bg.$value, srgb(0, 0, 0));
  });

  it('modifier applies the selected context tokens', () => {
    const resolver = new Resolver(themeDoc());

    const lightResult = resolver.resolve({ theme: 'light' });
    assert.deepEqual(lightResult.colors.background.$value, srgb(1, 1, 1));

    const darkResult = resolver.resolve({ theme: 'dark' });
    assert.deepEqual(darkResult.colors.background.$value, srgb(0, 0, 0));
  });

  it('modifier result overrides base tokens when ordered later', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: {
        base: {
          sources: [{ colors: { background: { $value: srgb(0.667, 0.667, 0.667), $type: 'color' } } }],
        },
      },
      modifiers: {
        theme: {
          contexts: {
            light: [{ colors: { background: { $value: srgb(1, 1, 1), $type: 'color' } } }],
            dark: [{ colors: { background: { $value: srgb(0, 0, 0), $type: 'color' } } }],
          },
          default: 'light',
        },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }],
    });

    const result = resolver.resolve({ theme: 'dark' });
    // Modifier (later) should win over base set (earlier)
    assert.deepEqual(result.colors.background.$value, srgb(0, 0, 0));
  });

  it('merges a $value a vendor keeps in $extensions, as all else there', () => {
    const x = (vendor: object, value?: object) => ({ x: { ...value, $extensions: { 'org.example': { $value: vendor } } } });
    const r = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [
        { type: 'set', name: 'a', sources: [x({ p: 1, q: 1 }, { $type: 'dimension', $value: { value: 1, unit: 'px' } })] },
        { type: 'modifier', name: 'm', default: 'off', contexts: { off: [], on: [x({ q: 2 })] } },
      ],
    });
    assert.deepEqual(r.resolve({ m: 'on' }).x.$extensions, { 'org.example': { $value: { p: 1, q: 2 } } });
    assert.equal(r.contextsOf('x').nonFactorable.length, 1);
  });

  it('groups tokens are deep-merged across sets, not replaced wholesale', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: {
        setA: {
          sources: [
            {
              colors: {
                primary: { $value: srgb(0, 0, 1), $type: 'color' },
                secondary: { $value: srgb(0, 1, 0), $type: 'color' },
              },
            },
          ],
        },
        setB: {
          sources: [
            {
              colors: {
                // overrides only primary, secondary must survive
                primary: { $value: srgb(1, 0, 0), $type: 'color' },
              },
            },
          ],
        },
      },
      resolutionOrder: [{ $ref: '#/sets/setA' }, { $ref: '#/sets/setB' }],
    });

    const result = resolver.resolve();
    assert.deepEqual(result.colors.primary.$value, srgb(1, 0, 0)); // overridden
    assert.deepEqual(result.colors.secondary.$value, srgb(0, 1, 0)); // preserved
  });

  it('inline sets work correctly in resolutionOrder', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [
        {
          name: 'inlineBase',
          type: 'set',
          sources: [{ spacing: { sm: { $value: px(4), $type: 'dimension' } } }],
        },
      ],
    });
    const result = resolver.resolve();
    assert.deepEqual(result.spacing.sm.$value, px(4));
  });

  it('inline modifiers work correctly in resolutionOrder', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [
        {
          name: 'theme',
          type: 'modifier',
          contexts: {
            light: [{ colors: { bg: { $value: srgb(1, 1, 1), $type: 'color' } } }],
            dark: [{ colors: { bg: { $value: srgb(0, 0, 0), $type: 'color' } } }],
          },
          default: 'light',
        },
      ],
    });
    const darkResult = resolver.resolve({ theme: 'dark' });
    assert.deepEqual(darkResult.colors.bg.$value, srgb(0, 0, 0));
  });
});

// ---------------------------------------------------------------------------
// 4. $ref resolution (§4.2)
// ---------------------------------------------------------------------------

describe('Resolver — $ref resolution', () => {
  it('resolves a $ref to a named set', () => {
    const resolver = new Resolver(singleSetDoc());
    const result = resolver.resolve();
    assert.ok(result.colors);
    assert.deepEqual(result.colors.primary.$value, srgb(0, 0, 1));
  });

  it('resolves a $ref to a named modifier', () => {
    const resolver = new Resolver(themeDoc());
    const result = resolver.resolve({ theme: 'dark' });
    assert.deepEqual(result.colors.background.$value, srgb(0, 0, 0));
  });

  it('applies $ref overrides shallowly', () => {
    // The spec: local keys on a ref object override the referenced value shallowly
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: {
        base: {
          sources: [{ spacing: { sm: { $value: px(4), $type: 'dimension' } } }],
          description: 'original description',
        },
      },
      resolutionOrder: [
        {
          $ref: '#/sets/base',
          description: 'overridden description',
        },
      ],
    });
    // Should not throw; we simply verify no runtime error occurs
    // (description is a set-level property, not token-level)
    assert.doesNotThrow(() => resolver.resolve());
  });

  it('resolves a $ref inside a modifier context source to a set', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: {
        lightTokens: {
          sources: [{ colors: { bg: { $value: srgb(1, 1, 1), $type: 'color' } } }],
        },
        darkTokens: {
          sources: [{ colors: { bg: { $value: srgb(0, 0, 0), $type: 'color' } } }],
        },
      },
      modifiers: {
        theme: {
          contexts: {
            light: [{ $ref: '#/sets/lightTokens' }],
            dark: [{ $ref: '#/sets/darkTokens' }],
          },
          default: 'light',
        },
      },
      resolutionOrder: [{ $ref: '#/modifiers/theme' }],
    });

    const light = resolver.resolve({ theme: 'light' });
    assert.deepEqual(light.colors.bg.$value, srgb(1, 1, 1));

    const dark = resolver.resolve({ theme: 'dark' });
    assert.deepEqual(dark.colors.bg.$value, srgb(0, 0, 0));
  });

  it('throws InvalidReferenceError for external (non-same-document) $ref', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [{ $ref: 'http://example.com/tokens.json' }],
    });
    assert.throws(
      () => resolver.resolve(),
      (e: unknown) => {
        assert.ok(e instanceof InvalidReferenceError);
        assert.match(e.message, /not supported/i);
        return true;
      },
    );
  });

  it('throws InvalidReferenceError when $ref points to resolutionOrder', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [{ $ref: '#/resolutionOrder/0' }],
    });
    assert.throws(
      () => resolver.resolve(),
      (e: unknown) => {
        assert.ok(e instanceof InvalidReferenceError);
        assert.match(e.message, /resolutionOrder/i);
        return true;
      },
    );
  });

  it('throws InvalidReferenceError when $ref cannot be resolved', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [{ $ref: '#/sets/nonexistent' }],
    });
    assert.throws(
      () => resolver.resolve(),
      (e: unknown) => {
        assert.ok(e instanceof InvalidReferenceError);
        assert.match(e.message, /nonexistent/);
        return true;
      },
    );
  });

  it('throws InvalidReferenceError when a modifier context references another modifier', () => {
    // A modifier MUST NOT reference another modifier from within a context
    const resolver = new Resolver({
      version: '2025-11-01',
      modifiers: {
        size: {
          contexts: {
            small: [],
            large: [],
          },
        },
        theme: {
          contexts: {
            light: [{ $ref: '#/modifiers/size' }], // FORBIDDEN
            dark: [],
          },
          default: 'light',
        },
      },
      resolutionOrder: [{ $ref: '#/modifiers/theme' }],
    });

    assert.throws(
      () => resolver.resolve({ theme: 'light', size: 'small' }),
      (e: unknown) => {
        assert.ok(e instanceof InvalidReferenceError);
        assert.match(e.message, /modifier/i);
        return true;
      },
    );
  });
});

describe('Resolver — a node cannot be both a token and a group', () => {
  const colour = (v: number) => ({ $type: 'color', $value: srgb(v, v, v) });
  const doc = (...sources: Record<string, any>[]): ResolverDocument => ({
    version: '2025-11-01',
    name: 'ds',
    sets: { base: { sources } },
    resolutionOrder: [{ $ref: '#/sets/base' }],
  });
  const refusal = {
    name: 'InvalidTokenError',
    message: "Cannot add 'color.brand.hover': 'color.brand' is already a token, so it cannot also be a group.",
  };

  it('refuses a token with a token inside it, at any depth', () => {
    const both = new Resolver(doc({ color: { brand: { ...colour(0), hover: colour(1) } } }));
    assert.throws(() => both.resolveToDesignSystem(), refusal);
    assert.throws(() => both.resolveAllToDesignSystem(), refusal);
    assert.throws(
      () => new Resolver(doc({ color: { brand: { ...colour(0), hover: { deep: colour(1) } } } })).resolveToDesignSystem(),
      refusal,
    );
  });

  it('refuses two sources that make one only once merged', () => {
    const sources = [{ color: { brand: colour(0) } }, { color: { brand: { hover: colour(1) } } }];
    assert.throws(() => new Resolver(doc(...sources)).resolveContextsToDesignSystem(), refusal);
    assert.throws(() => new Resolver(doc(...sources.reverse())).resolveContextsToDesignSystem(), refusal);
  });

  it('refuses either of the two, and what references them, in valueAt(), and answers for the rest', () => {
    const both = { color: { brand: { ...colour(0), hover: colour(1) } } };
    const alias = { $type: 'color', $value: '{color.brand.hover}' };
    const resolver = new Resolver(doc(both, { alias, other: colour(0.5) }));
    for (const path of ['color.brand', 'color.brand.hover', 'alias']) assert.throws(() => resolver.valueAt(path), refusal, path);
    assert.deepEqual(resolver.valueAt('other'), srgb(0.5, 0.5, 0.5));

    const contexts = { a: [{ color: { brand: colour(0) } }], b: [{ color: { brand: { hover: colour(1) } } }] };
    const apart = new Resolver({ ...doc(), modifiers: { m: { contexts } }, resolutionOrder: [{ $ref: '#/modifiers/m' }] });
    assert.deepEqual(apart.valueAt('color.brand', { m: 'a' }), srgb(0, 0, 0));
    assert.deepEqual(apart.valueAt('color.brand.hover', { m: 'b' }), srgb(1, 1, 1));
  });

  it('loads a token with a key beside its $value that holds no token', () => {
    const noted = { ...colour(0), comment: 'x', attributes: { category: 'brand', tags: ['a'] } };
    const collection = new Resolver(doc({ color: { brand: noted } })).resolveToDesignSystem().getCollection('ds')!;
    assert.deepEqual(collection.getAllPaths(), ['color.brand']);
    assert.deepEqual(collection.getToken('color.brand')!.$value, srgb(0, 0, 0));
  });
});

// ---------------------------------------------------------------------------
// 5. Alias preservation (tokens with $value references remain as-is)
// ---------------------------------------------------------------------------

describe('Resolver — alias tokens', () => {
  it('preserves alias $value strings in the flat output', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: {
        base: {
          sources: [
            {
              colors: {
                primary: { $value: srgb(0, 0, 1), $type: 'color' },
                cta: { $value: '{colors.primary}', $type: 'color' },
              },
            },
          ],
        },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }],
    });

    const result = resolver.resolve();
    // The alias must NOT be resolved at this level — just preserved
    assert.equal(result.colors.cta.$value, '{colors.primary}');
  });
});

// ---------------------------------------------------------------------------
// 6. Public accessors (plugin prerequisites)
// ---------------------------------------------------------------------------

describe('Resolver — public accessors', () => {
  it('exposes document name through the name getter', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      name: 'My DS',
      resolutionOrder: [],
    });

    assert.equal(resolver.name, 'My DS');
  });

  it('returns modifier names and contexts for top-level and inline modifiers', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      modifiers: {
        theme: {
          contexts: {
            light: [],
            dark: [],
          },
          default: 'light',
        },
      },
      resolutionOrder: [
        {
          name: 'density',
          type: 'modifier',
          contexts: {
            compact: [],
            spacious: [],
          },
          default: 'compact',
        },
      ],
    });

    assert.deepEqual(resolver.getModifiers(), [
      { name: 'theme', contexts: ['light', 'dark'], default: 'light' },
      { name: 'density', contexts: ['compact', 'spacious'], default: 'compact' },
    ]);
  });

  it('returns one empty permutation when no modifiers are declared', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [],
    });

    assert.deepEqual(resolver.getPermutations(), [{}]);
  });

  it('returns Cartesian-product permutations for multiple modifiers', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      modifiers: {
        theme: {
          contexts: { light: [], dark: [] },
          default: 'light',
        },
        density: {
          contexts: { compact: [], spacious: [] },
          default: 'compact',
        },
      },
      resolutionOrder: [],
    });

    assert.deepEqual(resolver.getPermutations(), [
      { theme: 'light', density: 'compact' },
      { theme: 'light', density: 'spacious' },
      { theme: 'dark', density: 'compact' },
      { theme: 'dark', density: 'spacious' },
    ]);
  });
});

describe('Resolver document metadata', () => {
  it('exposes the root description the spec allows', () => {
    // §2: "The document MAY provide a `description` at the root level. This
    // may be used to add additional explanation or context not present in
    // name." A consumer showing a system to a person wants both — `name`
    // alone is usually a slug.
    const resolver = new Resolver({
      version: '2025-11-01',
      name: 'demo',
      description: 'Starter design system — every token type, both themes.',
      sets: { base: { sources: [{ a: { $type: 'color', $value: srgb(0, 0, 0) } }] } },
      resolutionOrder: [{ $ref: '#/sets/base' }],
    });

    assert.strictEqual(resolver.name, 'demo');
    assert.strictEqual(resolver.description, 'Starter design system — every token type, both themes.');
  });

  it('leaves both undefined when the document omits them', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: { base: { sources: [{ a: { $type: 'color', $value: srgb(0, 0, 0) } }] } },
      resolutionOrder: [{ $ref: '#/sets/base' }],
    });

    assert.strictEqual(resolver.name, undefined);
    assert.strictEqual(resolver.description, undefined);
  });
});

describe('Resolver — a design system versioning itself', () => {
  /** A document whose `base` set carries whatever `$extensions` is passed. */
  const withSetExtensions = (extensions: Record<string, unknown>): Resolver =>
    new Resolver({
      version: '2025-11-01',
      name: 'demo',
      sets: {
        base: {
          $extensions: extensions,
          sources: [{ a: { $type: 'color', $value: srgb(0, 0, 0) } }],
        },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }],
    } as ResolverDocument);

  it('reads a version a set declares under the vendor namespace', () => {
    // §4.3: "An `$extensions` object MAY be added to any set, modifier, or
    // inline set/modifier" — the root is not among them, so a system that
    // wants to version itself hangs the value off a set.
    const resolver = withSetExtensions({ 'com.toghen': { version: '1.4.0' } });

    assert.strictEqual(resolver.getDeclaredVersion(), '1.4.0');
  });

  it('never returns the document format version', () => {
    // §4.1.2 fixes `version` at "2025-11-01" and reserves it for breaking
    // changes to the format. It is identical in every conforming document
    // and says nothing about the system described by it — so a document
    // declaring nothing of its own has no version to show.
    const resolver = new Resolver({
      version: '2025-11-01',
      name: 'demo',
      sets: { base: { sources: [{ a: { $type: 'color', $value: srgb(0, 0, 0) } }] } },
      resolutionOrder: [{ $ref: '#/sets/base' }],
    });

    assert.strictEqual(resolver.getDeclaredVersion(), undefined);
  });

  it('reads a version a modifier declares', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: { base: { sources: [{ a: { $type: 'color', $value: srgb(0, 0, 0) } }] } },
      modifiers: {
        theme: {
          $extensions: { 'com.toghen': { version: '2.0.0-rc.1' } },
          contexts: {
            light: [{ b: { $type: 'color', $value: srgb(1, 1, 1) } }],
            dark: [{ b: { $type: 'color', $value: srgb(0.067, 0.067, 0.067) } }],
          },
          default: 'light',
        },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }],
    } as ResolverDocument);

    assert.strictEqual(resolver.getDeclaredVersion(), '2.0.0-rc.1');
  });

  it('reads a version an inline set declares in resolutionOrder', () => {
    // §4.3 names inline sets and modifiers explicitly alongside the
    // declared kind, so a document written entirely inline is not excluded.
    const resolver = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [
        {
          name: 'base',
          type: 'set',
          $extensions: { 'com.toghen': { version: '0.9.0' } },
          sources: [{ a: { $type: 'color', $value: srgb(0, 0, 0) } }],
        },
      ],
    } as unknown as ResolverDocument);

    assert.strictEqual(resolver.getDeclaredVersion(), '0.9.0');
  });

  it('takes the first declaration when parts of one document disagree', () => {
    // A document contradicting itself about the version of the whole is a
    // contradiction to settle in the document, not to resolve by merging.
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: {
        base: {
          $extensions: { 'com.toghen': { version: '1.0.0' } },
          sources: [{ a: { $type: 'color', $value: srgb(0, 0, 0) } }],
        },
        extra: {
          $extensions: { 'com.toghen': { version: '9.9.9' } },
          sources: [{ b: { $type: 'color', $value: srgb(1, 1, 1) } }],
        },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/sets/extra' }],
    } as ResolverDocument);

    assert.strictEqual(resolver.getDeclaredVersion(), '1.0.0');
  });

  it('ignores another vendor namespace', () => {
    // §4.3: "the keys being vendor-specific namespaces. This allows multiple
    // tools to use this metadata without conflict." Reading someone else's
    // key is exactly the conflict namespacing exists to prevent.
    const resolver = withSetExtensions({ 'com.example.other': { version: '3.1.4' } });

    assert.strictEqual(resolver.getDeclaredVersion(), undefined);
    assert.strictEqual(resolver.getDeclaredVersion('com.example.other'), '3.1.4');
  });

  it('ignores a version that is not a non-empty string', () => {
    assert.strictEqual(
      withSetExtensions({ 'com.toghen': { version: 3 } }).getDeclaredVersion(),
      undefined,
      'a number is not a version string',
    );
    assert.strictEqual(
      withSetExtensions({ 'com.toghen': { version: '   ' } }).getDeclaredVersion(),
      undefined,
      'whitespace is not a version',
    );
    assert.strictEqual(
      withSetExtensions({ 'com.toghen': {} }).getDeclaredVersion(),
      undefined,
      'a namespace without a version declares nothing',
    );
  });

  it('trims surrounding whitespace', () => {
    assert.strictEqual(withSetExtensions({ 'com.toghen': { version: '  1.4.0\n' } }).getDeclaredVersion(), '1.4.0');
  });
});

// ---------------------------------------------------------------------------
// Overrides beside a $ref in resolutionOrder (Resolver §4.2: they MUST be treated as overrides)
// ---------------------------------------------------------------------------

describe('Resolver — overrides beside a $ref, honoured everywhere resolve() honours them', () => {
  const WHITE = { colorSpace: 'srgb', components: [1, 1, 1] };
  const BLACK = { colorSpace: 'srgb', components: [0, 0, 0] };
  const GREY = { colorSpace: 'srgb', components: [0.5, 0.5, 0.5] };
  const doc = (ref: Record<string, unknown>): ResolverDocument => ({
    version: '2025-11-01',
    name: 'ds',
    sets: { base: { sources: [{ bg: { $type: 'color', $value: WHITE } }] } },
    modifiers: { theme: { default: 'light', contexts: { light: [], dark: [{ bg: { $value: BLACK } }] } } },
    resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme', ...ref }],
  });

  it('takes a default given beside the $ref as the default', () => {
    const resolver = new Resolver(doc({ default: 'dark' }));
    assert.deepEqual(resolver.resolve({}).bg.$value, BLACK);
    assert.equal(resolver.getModeName({}), 'dark');
    assert.deepEqual(resolver.getModifiers(), [{ name: 'theme', contexts: ['light', 'dark'], default: 'dark' }]);
    assert.deepEqual(resolver.valueAt('bg', {}), BLACK);

    const collection = resolver.resolveContextsToDesignSystem().getCollection('ds')!;
    assert.deepEqual(collection.getModes(), ['dark', 'light']);
    assert.equal(collection.getDefaultMode(), 'dark');
    assert.deepEqual(collection.getToken('bg')!.$value, BLACK);
    assert.equal(collection.modeNamed('theme=light'), 'light');
    assert.equal(resolver.resolveAllToDesignSystem().getCollection('ds')!.getDefaultMode(), 'dark');
  });

  it('takes contexts given beside the $ref as the contexts, replaced whole', () => {
    const resolver = new Resolver(doc({ contexts: { light: [], dim: [{ bg: { $value: GREY } }] } }));
    assert.deepEqual(resolver.resolve({ theme: 'dim' }).bg.$value, GREY);
    assert.deepEqual(resolver.getPermutations(), [{ theme: 'light' }, { theme: 'dim' }]);
    assert.deepEqual(resolver.valueAt('bg', { theme: 'dim' }), GREY);
    assert.deepEqual(resolver.dependsOn('bg'), { direct: ['theme'], through: [] });
    assert.throws(() => resolver.resolve({ theme: 'dark' }), InvalidInputError);

    const system = resolver.resolveContextsToDesignSystem();
    assert.deepEqual(system.resolveValue('ds.bg', 'theme=dim'), GREY);
  });

  it('refuses a default given beside the $ref that names no context', () => {
    assert.throws(() => new Resolver(doc({ default: 'dusk' })), ResolverValidationError);
  });
});

// ---------------------------------------------------------------------------
// Sources and contexts of the wrong shape (Resolver §4.1: a set MUST contain sources, a modifier MUST declare contexts)
// ---------------------------------------------------------------------------

describe('Resolver — sources and contexts of the wrong shape', () => {
  const GAP = { gap: { $type: 'dimension', $value: px(4) } };
  const set = (base: unknown) => ({ version: '2025-11-01', sets: { base }, resolutionOrder: [{ $ref: '#/sets/base' }] });
  const modifier = (theme: unknown) => ({ version: '2025-11-01', modifiers: { theme }, resolutionOrder: [{ $ref: '#/modifiers/theme' }] });
  const order = (item: unknown) => ({ ...set({ sources: [GAP] }), resolutionOrder: [item] });

  const SHAPES: Array<[what: string, doc: unknown, message: RegExp]> = [
    ['a set with its sources misspelt', set({ source: [GAP] }), /The "sources" of set "base".* must be an array/],
    ['a set whose sources are an object', set({ sources: GAP }), /The "sources" of set "base".* must be an array/],
    ['a set that is null', set(null), /The "sources" of set "base".* must be an array/],
    ['a set nothing names', { ...order({ $ref: '#/sets/base' }), sets: { base: { sources: [GAP] }, spare: {} } }, /set "spare"/],
    [
      'a set given its sources only beside its $ref',
      { ...order({ $ref: '#/sets/base', sources: [GAP] }), sets: { base: {} } },
      /set "base"/,
    ],
    ['a source that is null', set({ sources: [null] }), /The "sources" of set "base".* must hold objects only, got null/],
    ['a source that is a file name', set({ sources: ['a.json'] }), /must hold objects only, got "a\.json"/],
    ['a source whose $ref is a number', set({ sources: [{ $ref: 5 }] }), /set "base".* must give a \$ref as a string, got 5/],
    [
      'sources beside a $ref that are no array',
      order({ $ref: '#/sets/base', sources: GAP }),
      /The "sources" of \$ref "#\/sets\/base".* must be an array/,
    ],
    ['an inline set with no sources', order({ type: 'set', name: 'extra' }), /The "sources" of set "extra".* must be an array/],
    ['a modifier with no contexts', modifier({ default: 'a' }), /The "contexts" of modifier "theme".* must be an object/],
    ['a modifier that is null', modifier(null), /The "contexts" of modifier "theme".* must be an object/],
    ['a context that is one source', modifier({ contexts: { a: GAP, b: [] } }), /Context "a" of modifier "theme".* must be an array/],
    ['a context that is null', modifier({ contexts: { a: [], b: null } }), /Context "b" of modifier "theme".* must be an array/],
    ['an inline modifier with no contexts', order({ type: 'modifier', name: 'm' }), /The "contexts" of modifier "m".* must be an object/],
    ['an item of resolutionOrder that is null', order(null), /"resolutionOrder".* must hold objects only, got null/],
    ['an item of resolutionOrder whose $ref is a number', order({ $ref: 5 }), /"resolutionOrder".* must give a \$ref as a string, got 5/],
  ];

  for (const [what, doc, message] of SHAPES) {
    it(`refuses ${what}, alone and through load()`, async () => {
      assert.throws(() => new Resolver(doc as ResolverDocument), { name: 'ResolverValidationError', message });
      await assert.rejects(load('ds.resolver.json', { read: async () => JSON.stringify(doc) }), {
        name: 'ResolverValidationError',
        message,
      });
    });
  }

  it('takes a set and a context with no source', async () => {
    const doc = { ...modifier({ default: 'a', contexts: { a: [], b: [] } }), sets: { base: { sources: [] } } } as ResolverDocument;
    assert.deepEqual(new Resolver(doc).resolve(), {});
    const { document } = await load('ds.resolver.json', { read: async () => JSON.stringify(doc) });
    assert.deepEqual(new Resolver(document).resolve(), {});
  });

  it('refuses a $ref to a modifier there is none of in every answer', () => {
    const resolver = new Resolver(order({ $ref: '#/modifiers/nope' }) as ResolverDocument);
    for (const ask of [() => resolver.resolve(), () => resolver.contextsOf('gap'), () => resolver.dependsOn('gap')]) {
      assert.throws(ask, { name: 'InvalidReferenceError', message: '$ref "#/modifiers/nope" could not be resolved within the document.' });
    }
  });
});

// ---------------------------------------------------------------------------
// A name read from a pointer is the name the document gives (RFC 6901)
// ---------------------------------------------------------------------------

describe('Resolver — a set or modifier whose name a pointer escapes', () => {
  const WHITE = srgb(1, 1, 1);
  const BLACK = srgb(0, 0, 0);
  const doc = (modifier: string, segment: string, withDefault = true): ResolverDocument => ({
    version: '2025-11-01',
    name: 'ds',
    sets: { base: { sources: [{ bg: { $type: 'color', $value: WHITE } }] } },
    modifiers: { [modifier]: { ...(withDefault ? { default: 'light' } : {}), contexts: { light: [], dark: [{ bg: { $value: BLACK } }] } } },
    resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: `#/modifiers/${segment}` }],
  });

  // The last two are written as they are, though a percent-decoder would read another name in them.
  for (const [name, segment] of [
    ['color/scheme', 'color~1scheme'],
    ['a~b', 'a~0b'],
    ['my mod', 'my%20mod'],
    ['50%', '50%'],
    ['a%20b', 'a%20b'],
  ]) {
    it(`takes the context asked for of "${name}", named by "${segment}"`, () => {
      const resolver = new Resolver(doc(name, segment));
      assert.deepEqual(resolver.resolve({ [name]: 'dark' }).bg.$value, BLACK);
      assert.deepEqual(resolver.valueAt('bg', { [name]: 'dark' }), BLACK);
      assert.deepEqual(resolver.dependsOn('bg'), { direct: [name], through: [] });
      assert.deepEqual(resolver.resolveContextsToDesignSystem().resolveValue('ds.bg', `${name}=dark`), BLACK);
      assert.deepEqual(
        resolver.getModifiers('precedence').map((m) => m.name),
        [name],
      );
      assert.deepEqual(new Resolver(doc(name, segment, false)).resolve({ [name]: 'dark' }).bg.$value, BLACK);
      assert.throws(() => new Resolver(doc(name, segment, false)).resolve({}), new RegExp(`Modifier "${name}" has no default`));
    });
  }

  it('takes the overrides beside such a $ref, and counts the name once', () => {
    const named = doc('my mod', 'my%20mod');
    const [base, ref] = named.resolutionOrder;
    const overridden = new Resolver({ ...named, resolutionOrder: [base, { ...ref, default: 'dark' }] });
    assert.deepEqual(overridden.resolve({}).bg.$value, BLACK);
    assert.throws(
      () => new Resolver({ ...named, resolutionOrder: [base, ref, { $ref: '#/modifiers/my mod' }] }),
      /Duplicate name "my mod"/,
    );
  });

  it('finds a set by its percent-encoded name only when none has the name as written', () => {
    const one = (v: typeof WHITE) => ({ sources: [{ bg: { $type: 'color', $value: v } }] });
    const resolve = (sets: ResolverDocument['sets'], segment: string) =>
      new Resolver({ version: '2025-11-01', sets, resolutionOrder: [{ $ref: `#/sets/${segment}` }] }).resolve().bg.$value;
    assert.deepEqual(resolve({ 'my set': one(BLACK) }, 'my%20set'), BLACK);
    assert.deepEqual(resolve({ '50%': one(BLACK) }, '50%'), BLACK);
    assert.deepEqual(resolve({ 'a b': one(WHITE), 'a%20b': one(BLACK) }, 'a%20b'), BLACK);
  });

  it('names the modifier as the document does when a source refers to it', () => {
    const inside = doc('color/scheme', 'color~1scheme');
    inside.sets!.base.sources.push({ $ref: '#/modifiers/color~1scheme' });
    assert.throws(() => new Resolver(inside).resolve({}), /A set references modifier "color\/scheme" via \$ref/);
  });

  it('refuses a pointer that goes on past the name, naming it, in every answer', () => {
    const doc = (order: string, source: string): ResolverDocument => ({
      version: '2025-11-01',
      sets: { s: { sources: [{ gap: { $type: 'dimension', $value: px(1) } }] }, t: { sources: [{ $ref: source }] } },
      modifiers: { m: { default: 'a', contexts: { a: [], b: [] } } },
      resolutionOrder: [{ $ref: order }, { $ref: '#/sets/t' }],
    });
    for (const [order, source, message] of [
      ['#/sets/s/sources', '#/sets/s', '$ref "#/sets/s/sources" does not point to a set or modifier.'],
      ['#/sets/s/sources/0/gap', '#/sets/s', '$ref "#/sets/s/sources/0/gap" does not point to a set or modifier.'],
      ['#/modifiers/m/contexts/b', '#/sets/s', '$ref "#/modifiers/m/contexts/b" does not point to a set or modifier.'],
      ['#/sets/s', '#/sets/s/sources/0', '$ref "#/sets/s/sources/0" in a token source must point to a named set (#/sets/<name>).'],
    ]) {
      const resolver = new Resolver(doc(order, source));
      for (const ask of [() => resolver.resolve(), () => resolver.valueAt('gap'), () => resolver.contextsOf('gap')]) {
        assert.throws(ask, { name: 'InvalidReferenceError', message });
      }
    }
  });

  it('refuses a pointer that names what every object has, and one that does not start with #/', () => {
    const at = ($ref: string) => new Resolver({ version: '2025-11-01', sets: {}, modifiers: {}, resolutionOrder: [{ $ref }] });
    assert.throws(() => at('#/sets/constructor').resolve(), /\$ref "#\/sets\/constructor" could not be resolved within the document/);
    assert.throws(() => at('#/modifiers/constructor').resolve(), InvalidReferenceError);
    assert.throws(() => at('#sets/base').resolve(), {
      name: 'InvalidReferenceError',
      message: '$ref "#sets/base" is not a JSON Pointer: a pointer starts with "#/".',
    });
  });
});

// ---------------------------------------------------------------------------
// Names in an input match as resolve() matches them, without regard to case (Resolver §5.1)
// ---------------------------------------------------------------------------

describe('Resolver — modifier and context names match without regard to case, as the document spells them', () => {
  const WHITE = { colorSpace: 'srgb', components: [1, 1, 1] };
  const BLACK = { colorSpace: 'srgb', components: [0, 0, 0] };
  const doc = (): ResolverDocument => ({
    version: '2025-11-01',
    name: 'ds',
    sets: {
      base: { sources: [{ bg: { $type: 'color', $value: WHITE }, gap: { $type: 'dimension', $value: { value: 4, unit: 'px' } } }] },
    },
    modifiers: {
      theme: { default: 'light', contexts: { light: [], dark: [{ bg: { $value: BLACK } }] } },
      density: { default: 'regular', contexts: { regular: [], compact: [{ gap: { $value: { value: 2, unit: 'px' } } }] } },
    },
    resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }, { $ref: '#/modifiers/density' }],
  });

  it('names a mode by the contexts as the document spells them', () => {
    const resolver = new Resolver(doc());
    assert.equal(resolver.getModeName({ Theme: 'DARK' }), 'dark/regular');
    assert.equal(resolver.getModeName({ THEME: 'dark', Density: 'Compact' }), 'dark/compact');
    assert.throws(() => resolver.getModeName({ tone: 'warm' }), InvalidInputError);
  });

  it('builds a combination named in any case as the one the document spells', () => {
    const combinations: Array<Record<string, string>> = [
      { Theme: 'dark', density: 'compact' },
      { theme: 'DARK', DENSITY: 'Compact' },
    ];
    for (const combination of combinations) {
      const system = new Resolver(doc()).resolveContextsToDesignSystem([combination]);
      const collection = system.getCollection('ds')!;
      assert.ok(collection.getModes().includes('dark/compact'), collection.getModes().join(', '));
      assert.deepEqual(system.resolveValue('ds.bg', 'theme=dark density=compact'), BLACK);
      assert.deepEqual(system.resolveValue('ds.gap', 'theme=dark density=compact'), { value: 2, unit: 'px' });
    }
  });
});

// ---------------------------------------------------------------------------
// A name the Object prototype holds is an ordinary name in a document
// ---------------------------------------------------------------------------

describe('Resolver — __proto__, constructor and valueOf are ordinary names in a document', () => {
  it('keeps them as groups and tokens, from a document parsed from JSON', () => {
    const text = JSON.stringify({
      version: '2025-11-01',
      name: 'ds',
      sets: {
        s: {
          sources: [
            { '~proto~': { evil: { $type: 'dimension', $value: { value: 1, unit: 'px' } } } },
            { constructor: { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 1, 1] } } },
            { valueOf: { a: { $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 0] } } } },
          ],
        },
      },
      resolutionOrder: [{ $ref: '#/sets/s' }],
    }).replace('~proto~', '__proto__');
    const resolver = new Resolver(JSON.parse(text));

    assert.deepEqual(Object.keys(resolver.resolve()), ['__proto__', 'constructor', 'valueOf']);
    const collection = resolver.resolveToDesignSystem().getCollection('ds')!;
    assert.deepEqual(collection.getAllPaths(), ['__proto__.evil', 'constructor', 'valueOf.a']);
    assert.deepEqual(collection.getToken('__proto__.evil')!.$value, { value: 1, unit: 'px' });
    assert.equal(({} as Record<string, unknown>).evil, undefined);
  });

  it('reads a token under one with valueAt(), and writes nothing into what every object has', () => {
    const token = (value: number) => ({ $type: 'dimension', $value: px(value) });
    const base = JSON.parse(
      JSON.stringify({ constructor: { a: token(1) }, toString: { b: token(2) }, '~proto~': { c: token(3) } }).replace(
        '~proto~',
        '__proto__',
      ),
    );
    const resolver = new Resolver({
      version: '2025-11-01',
      name: 'ds',
      sets: { s: { sources: [base] } },
      resolutionOrder: [{ $ref: '#/sets/s' }],
    });
    const system = resolver.resolveToDesignSystem();

    for (const path of ['constructor.a', 'toString.b', '__proto__.c']) {
      assert.deepEqual(resolver.valueAt(path), system.resolveValue(`ds.${path}`), path);
    }
    assert.equal((Object as unknown as Record<string, unknown>).a, undefined);
    assert.equal((Object.prototype.toString as unknown as Record<string, unknown>).b, undefined);
    assert.equal(({} as Record<string, unknown>).c, undefined);
  });

  it('takes them as the names of a modifier and of its contexts', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      name: 'ds',
      sets: { s: { sources: [{ gap: { $type: 'dimension', $value: px(8) } }] } },
      modifiers: { constructor: { default: 'plain', contexts: { plain: [], valueOf: [{ gap: { $value: px(4) } }] } } },
      resolutionOrder: [{ $ref: '#/sets/s' }, { $ref: '#/modifiers/constructor' }],
    });

    assert.deepEqual(resolver.resolve({}).gap.$value, px(8));
    const collection = resolver.resolveContextsToDesignSystem().getCollection('ds')!;
    assert.deepEqual(collection.getModes(), ['plain', 'valueOf']);
    assert.deepEqual(collection.getToken('gap', 'constructor=valueOf')!.$value, px(4));

    const contexts = JSON.parse('{ "plain": [], "__proto__": [{ "gap": { "$value": { "value": 2, "unit": "px" } } }] }');
    const other = new Resolver({
      version: '2025-11-01',
      sets: { s: { sources: [{ gap: { $type: 'dimension', $value: px(8) } }] } },
      modifiers: { m: { default: 'plain', contexts } },
      resolutionOrder: [{ $ref: '#/sets/s' }, { $ref: '#/modifiers/m' }],
    });
    assert.deepEqual(other.valueAt('gap', { m: '__proto__' }), px(2));
  });

  it('answers alike for a modifier named __proto__ in every build, alone and through load()', async () => {
    const text = JSON.stringify({
      version: '2025-11-01',
      name: 'ds',
      sets: { s: { sources: [{ gap: { $type: 'dimension', $value: px(1) } }] } },
      modifiers: { '~proto~': { default: 'a', contexts: { a: [], '~proto~': [{ gap: { $value: px(2) } }] } } },
      resolutionOrder: [{ $ref: '#/sets/s' }, { $ref: '#/modifiers/~proto~' }],
    }).replaceAll('~proto~', '__proto__');
    const { document } = await load('ds.resolver.json', { read: async () => text });

    for (const resolver of [new Resolver(JSON.parse(text)), new Resolver(document)]) {
      const chosen = { ['__proto__']: '__proto__' };
      assert.deepEqual(resolver.getPermutations(), [{ ['__proto__']: 'a' }, chosen]);
      assert.deepEqual(resolver.valueAt('gap', chosen), px(2));
      for (const system of [resolver.resolveAllToDesignSystem(), resolver.resolveContextsToDesignSystem()]) {
        assert.deepEqual(system.getCollection('ds')!.getModes(), ['a', '__proto__']);
        assert.deepEqual(system.resolveValue('ds.gap'), px(1));
        assert.deepEqual(system.resolveValue('ds.gap', '__proto__=__proto__'), px(2));
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Safe sharing: what the resolver gives out is not the document
// ---------------------------------------------------------------------------

describe('Resolver — what it gives out shares nothing with the document', () => {
  const tryToChange = (change: () => void) => {
    try {
      change();
    } catch {
      // refused: frozen, which is as safe as a copy
    }
  };
  const doc = (): ResolverDocument => ({
    version: '2025-11-01',
    name: 'ds',
    sets: {
      base: {
        sources: [
          {
            bg: {
              $type: 'color',
              $value: { colorSpace: 'srgb', components: [1, 1, 1] },
              $extensions: { 'org.example': { note: 'kept' } },
            },
          },
        ],
      },
    },
    resolutionOrder: [{ $ref: '#/sets/base' }],
  });

  it('returns from resolve() a structure the caller may change', () => {
    const document = doc();
    const resolver = new Resolver(document);
    const tokens = resolver.resolve();
    tokens.bg.$value.components[0] = 0;
    tokens.bg.$extensions['org.example'].note = 'changed';

    assert.deepEqual((document.sets!.base.sources[0] as any).bg.$value.components, [1, 1, 1]);
    assert.deepEqual(resolver.resolve().bg.$value.components, [1, 1, 1]);
    assert.deepEqual(resolver.resolve().bg.$extensions, { 'org.example': { note: 'kept' } });
  });

  it('gives out chains and modifiers through which neither the document nor a later answer changes', () => {
    const document = doc();
    document.modifiers = {
      theme: { default: 'light', contexts: { light: [], dark: [{ bg: { $value: { colorSpace: 'srgb', components: [0, 0, 0] } } }] } },
    };
    document.resolutionOrder.push({ $ref: '#/modifiers/theme' });
    const resolver = new Resolver(document);
    const chains = resolver.contextsOf('bg').chains;
    tryToChange(() => {
      (chains.$value!.base as any).components[0] = 0.5;
    });
    tryToChange(() => {
      (chains.$extensions!.base as any)['org.example'].note = 'changed';
    });

    assert.deepEqual((document.sets!.base.sources[0] as any).bg.$value.components, [1, 1, 1]);
    assert.deepEqual((document.sets!.base.sources[0] as any).bg.$extensions, { 'org.example': { note: 'kept' } });
    assert.deepEqual(resolver.valueAt('bg', {}), { colorSpace: 'srgb', components: [1, 1, 1] });
    assert.deepEqual(resolver.contextsOf('bg').chains.$extensions!.base, { 'org.example': { note: 'kept' } });
  });

  it('reads the document as it was when the resolver was made', () => {
    const document = doc();
    const resolver = new Resolver(document);
    (document.sets!.base.sources[0] as any).bg.$value.components[0] = 0;
    assert.deepEqual(resolver.resolve().bg.$value.components, [1, 1, 1]);
  });

  it('gives out tokens through which neither the document nor the stored token changes', () => {
    const document = doc();
    const system = new Resolver(document).resolveToDesignSystem();
    const resolved = system.resolveToken('ds.bg')!;
    tryToChange(() => {
      resolved.$extensions!['org.example'].note = 'changed';
    });
    tryToChange(() => {
      system.getCollection('ds')!.getToken('bg')!.$value.components[0] = 0;
    });

    assert.deepEqual((document.sets!.base.sources[0] as any).bg.$extensions, { 'org.example': { note: 'kept' } });
    assert.deepEqual(system.getCollection('ds')!.getToken('bg')!.$extensions, { 'org.example': { note: 'kept' } });
    assert.deepEqual(system.resolveValue('ds.bg'), { colorSpace: 'srgb', components: [1, 1, 1] });
  });
});

// ---------------------------------------------------------------------------
// A set whose sources refer back to it (Resolver §4.2: reference objects MUST NOT be circular)
// ---------------------------------------------------------------------------

describe('Resolver — the names of a document', () => {
  const of = (source: object, context: object = {}) =>
    new Resolver({
      version: '2025-11-01',
      sets: { base: { sources: [source] } },
      modifiers: { theme: { default: 'light', contexts: { light: [], dark: [context] } } },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }],
    } as ResolverDocument);
  const refused = (make: () => unknown, message: RegExp) => assert.throws(make, { name: 'InvalidTokenError', message });

  it('refuses a dot in the name of a token or a group, in a set and in a context, and suggests another', () => {
    refused(() => of({ space: { '1.5': { $type: 'dimension', $value: px(6) } } }), /"1\.5" in "space".*"1_5"/);
    refused(() => of({ 'v2.0': { ink: { $type: 'color', $value: srgb(0, 0, 0) } } }), /"v2\.0" at the root.*"v2_0"/);
    refused(() => of({}, { space: { deep: { '1.5': { $value: px(6) } } } }), /"1\.5" in "space\.deep"/);
  });

  it('refuses one in the sources written beside a $ref', () => {
    const doc = {
      version: '2025-11-01',
      sets: { base: { sources: [] } },
      resolutionOrder: [{ $ref: '#/sets/base', sources: [{ '1.5': { $value: px(6) } }] }],
    };
    refused(() => new Resolver(doc), /"1\.5"/);
  });

  it('lets a dot be inside a $value and $extensions, and beside a $value', () => {
    const value = { $type: 'x', $value: { 'a.b': { c: 1 } }, $extensions: { 'org.example': { 'a.b': {} } }, 'a.b': {} };
    assert.doesNotThrow(() => of({ $extensions: { 'com.toghen': {} }, group: { $extensions: { 'org.example': {} }, value } }));
  });

  it('refuses $root at the root of the document, and as a group', () => {
    refused(() => of({ $root: { $value: px(1) } }), /\$root.*no group/);
    refused(() => of({ a: { $root: { b: { $value: px(1) } } } }), /"a\.\$root" is a group/);
  });
});

describe('Resolver — a dot in the name of the document', () => {
  const made = (ink: unknown = srgb(0, 0, 0)) =>
    new Resolver({
      version: '2025-11-01',
      name: 'Kit 2.0',
      sets: { base: { sources: [{ color: { $type: 'color', ink: { $value: ink }, text: { $value: '{color.ink}' } } }] } },
      resolutionOrder: [{ $ref: '#/sets/base' }],
    });

  it('is a hyphen in the collection of every build, and stays in the name of the resolver', () => {
    const r = made();
    assert.equal(r.name, 'Kit 2.0');
    for (const system of [r.resolveToDesignSystem(), r.resolveAllToDesignSystem(), r.resolveContextsToDesignSystem()]) {
      assert.deepEqual(system.getCollectionNames(), ['Kit 2-0']);
      assert.deepEqual(system.resolveValue('Kit 2-0.color.text'), srgb(0, 0, 0));
      assert.equal(system.referencesOf('color.text')[0].to, 'Kit 2-0.color.ink');
      assert.equal(system.cssPropertyNameOf('color.text'), '--color-text');
    }
  });

  it('is a hyphen in the errors of a chain, as in the build', () => {
    assert.throws(() => made('nope').contextsOf('color.ink'), /"Kit 2-0\.color\.ink"/);
    assert.throws(
      () => made('{color.gone}').dependsOn('color.ink'),
      (e: any) => e.collectionName === 'Kit 2-0',
    );
  });

  it('is a hyphen in the name load() takes from a folder', async () => {
    const { document } = await load('kits/v1.2/a.tokens.json', {
      read: async () => JSON.stringify({ gap: { $type: 'dimension', $value: px(4) } }),
    });
    assert.deepEqual(new Resolver(document).resolveToDesignSystem().resolveValue('v1-2.gap'), px(4));
  });
});

describe('Resolver — a $type at the root of a source', () => {
  const sources = (...list: object[]) =>
    new Resolver({ version: '2025-11-01', name: 'ds', sets: { base: { sources: list } }, resolutionOrder: [{ $ref: '#/sets/base' }] });

  it('is the type of its own tokens, and of no other source', () => {
    const r = sources(
      { $type: 'dimension', gap: { $value: '8px' }, space: { md: { $value: '16px' } } },
      { $type: 'color', ink: { $value: srgb(0, 0, 0) } },
      { note: { $value: '8px' } },
    );
    const system = r.resolveToDesignSystem();
    assert.deepEqual(system.resolveValue('ds.gap'), px(8));
    assert.deepEqual(system.resolveValue('ds.space.md'), px(16));
    assert.equal(system.resolveToken('ds.ink')!.$type, 'color');
    assert.equal(system.resolveToken('ds.note')!.$type, '');
    assert.deepEqual(r.valueAt('space.md'), px(16));
    assert.equal('$type' in r.resolve(), false, 'the root of the merge says nothing of tokens of other sources');
  });

  it('refuses a value it cannot read', () => {
    assert.throws(
      () => sources({ $type: 'color', ink: { $value: 'not a colour' } }).resolveToDesignSystem(),
      /'not a colour' cannot be computed/,
    );
  });

  it('gives way to a $type below it and to the type of what a token refers to', () => {
    const system = sources({
      $type: 'dimension',
      ink: { $type: 'color', $value: srgb(0, 0, 0) },
      text: { $value: '{ink}' },
      tint: { $type: 'color', a: { $value: srgb(1, 1, 1) } },
    }).resolveToDesignSystem();
    for (const path of ['ink', 'text', 'tint.a']) assert.equal(system.resolveToken(`ds.${path}`)!.$type, 'color', path);
  });

  it('is read in a context of a modifier too', () => {
    const r = new Resolver({
      version: '2025-11-01',
      name: 'ds',
      modifiers: {
        density: {
          default: 'regular',
          contexts: {
            regular: [{ $type: 'dimension', gap: { $value: '8px' } }],
            compact: [{ $type: 'dimension', gap: { $value: '4px' } }],
          },
        },
      },
      resolutionOrder: [{ $ref: '#/modifiers/density' }],
    });
    assert.deepEqual(r.contextsOf('gap').chains.$value!.links[0].steps.compact, { value: px(4) });
    assert.deepEqual(r.resolveAllToDesignSystem().resolveValue('ds.gap', 'compact'), px(4));
  });
});

describe('Resolver — a set whose sources refer back to it', () => {
  const GAP = { $type: 'dimension', $value: { value: 4, unit: 'px' } };

  it('throws InvalidReferenceError naming the cycle, for a set naming itself or one that names it back', () => {
    const itself: ResolverDocument = {
      version: '2025-11-01',
      sets: { a: { sources: [{ gap: GAP }, { $ref: '#/sets/a' }] } },
      resolutionOrder: [{ $ref: '#/sets/a' }],
    };
    const around: ResolverDocument = {
      version: '2025-11-01',
      sets: { a: { sources: [{ $ref: '#/sets/b' }] }, b: { sources: [{ gap: GAP }, { $ref: '#/sets/a' }] } },
      resolutionOrder: [{ $ref: '#/sets/a' }],
    };
    assert.throws(() => new Resolver(itself).resolve(), { name: 'InvalidReferenceError', message: /#\/sets\/a → #\/sets\/a/ });
    assert.throws(() => new Resolver(around).resolve(), { name: 'InvalidReferenceError', message: /#\/sets\/a → #\/sets\/b → #\/sets\/a/ });
    assert.throws(() => new Resolver(around).contextsOf('gap'), InvalidReferenceError);
  });

  it('reads the set itself from the sources that replace its own beside a $ref, which is no cycle', async () => {
    const own = { gap: GAP, pad: GAP };
    const over = { gap: { $type: 'dimension', $value: px(8) } };
    const extended = { $ref: '#/sets/a', sources: [{ $ref: '#/sets/a' }, over] };
    const doc = (sources: unknown[], order: unknown) =>
      ({ version: '2025-11-01', sets: { a: { sources: [own] }, b: { sources } }, resolutionOrder: [order] }) as ResolverDocument;

    for (const named of [doc([], extended), doc([extended], { $ref: '#/sets/b' })]) {
      const { document } = await load('ds.resolver.json', { read: async () => JSON.stringify(named) });
      for (const resolver of [new Resolver(named), new Resolver(document)]) {
        assert.deepEqual(resolver.resolve().gap.$value, px(8));
        assert.deepEqual(resolver.resolve().pad.$value, px(4));
        assert.deepEqual(resolver.valueAt('gap'), px(8));
      }
    }

    const files: Record<string, unknown> = {
      'ds.resolver.json': doc([], { $ref: '#/sets/a', sources: [{ $ref: '#/sets/a' }, { $ref: 'over.json' }] }),
      'over.json': over,
    };
    const { document } = await load('ds.resolver.json', { read: async (location) => JSON.stringify(files[location]) });
    assert.deepEqual(new Resolver(document).resolve().gap.$value, px(8));
  });

  it('refuses a set that holds a $ref to itself, whatever is written beside it', () => {
    const parent = { sources: [{ $ref: '#/sets/a', sources: [{ gap: GAP }] }] };
    const around = { sources: [{ $ref: '#/sets/a', sources: [{ $ref: '#/sets/b' }] }] };
    for (const sets of [{ a: parent }, { a: { sources: [] }, b: around }]) {
      const doc = { version: '2025-11-01', sets, resolutionOrder: [{ $ref: `#/sets/${Object.keys(sets).pop()}` }] };
      assert.throws(() => new Resolver(doc as unknown as ResolverDocument).resolve(), {
        name: 'InvalidReferenceError',
        message: /closes a cycle/,
      });
    }
  });

  it('still reads a set that two sources name, which is no cycle', () => {
    const resolver = new Resolver({
      version: '2025-11-01',
      sets: { base: { sources: [{ gap: GAP }] }, both: { sources: [{ $ref: '#/sets/base' }, { $ref: '#/sets/base' }] } },
      resolutionOrder: [{ $ref: '#/sets/both' }],
    });
    assert.deepEqual(resolver.resolve().gap.$value, { value: 4, unit: 'px' });
  });
});
