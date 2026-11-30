import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PRODUCTS,
  deriveProductMeta,
  formatInstallmentText,
  getProductInstallments,
} from './marketplaceCatalog';

test('900 BRL products and iPhone 14 Pro use 2x interest-free installments with exact values', () => {
  const xboxSeriesS = PRODUCTS.find((p) => p.id === 7);
  const iphone14Pro = PRODUCTS.find((p) => p.id === 19);
  const iphone13Pro = PRODUCTS.find((p) => p.id === 20);

  assert.ok(xboxSeriesS);
  assert.ok(iphone14Pro);
  assert.ok(iphone13Pro);

  assert.equal(xboxSeriesS.price, 900);
  assert.equal(iphone13Pro.price, 900);
  assert.equal(iphone14Pro.price, 1427);

  assert.equal(getProductInstallments(xboxSeriesS), 2);
  assert.equal(getProductInstallments(iphone13Pro), 2);
  assert.equal(getProductInstallments(iphone14Pro), 2);

  assert.match(
    formatInstallmentText(xboxSeriesS.price, deriveProductMeta(xboxSeriesS).installmentsMax),
    /em até 2x de R\$\s*450,00 sem juros/
  );
  assert.match(
    formatInstallmentText(iphone13Pro.price, deriveProductMeta(iphone13Pro).installmentsMax),
    /em até 2x de R\$\s*450,00 sem juros/
  );
  assert.match(
    formatInstallmentText(iphone14Pro.price, deriveProductMeta(iphone14Pro).installmentsMax),
    /em até 2x de R\$\s*713,50 sem juros/
  );
});
