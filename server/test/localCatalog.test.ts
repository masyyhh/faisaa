import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  searchLocalProducts,
  searchAgumaguProducts,
  searchAguheyoProducts,
} from '../src/services/localCatalogService.js';

describe('Local Shop Product Catalog Service (localCatalogService.ts)', () => {
  it('1. Returns empty products array for short or whitespace queries', async () => {
    const resEmpty = await searchLocalProducts('');
    assert.equal(resEmpty.success, true);
    assert.equal(resEmpty.products.length, 0);

    const resSingleChar = await searchLocalProducts('a');
    assert.equal(resSingleChar.success, true);
    assert.equal(resSingleChar.products.length, 0);
  });

  it('2. Agumagu search handles offline or network errors gracefully with fallback array', async () => {
    const items = await searchAgumaguProducts('milk', 3);
    assert.ok(Array.isArray(items));
    for (const item of items) {
      assert.equal(item.source, 'agumagu_trade_gov');
      assert.equal(item.currency, 'MVR');
      assert.ok(typeof item.price === 'number');
    }
  });

  it('3. Aguheyo search handles requests and returns properly typed shop product models', async () => {
    const items = await searchAguheyoProducts('watch', 2);
    assert.ok(Array.isArray(items));
    for (const item of items) {
      assert.equal(item.source, 'aguheyo');
      assert.ok(item.price >= 0);
      assert.ok(item.storeName.length > 0);
    }
  });

  it('4. Unified search merges and deduplicates results within maxResults limit', async () => {
    const res = await searchLocalProducts('tea', { maxResults: 5 });
    assert.equal(res.success, true);
    assert.ok(res.products.length <= 5);
    assert.ok(typeof res.sources.agumaguCount === 'number');
    assert.ok(typeof res.sources.aguheyoCount === 'number');
  });
});
