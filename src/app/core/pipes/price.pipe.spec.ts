import { PricePipe } from './price.pipe';
import { formatPrice } from '../utils/format-price';

describe('PricePipe', () => {
  const pipe = new PricePipe();

  it('formats numeric prices consistently with formatPrice', () => {
    expect(pipe.transform(95000)).toBe(formatPrice(95000));
    expect(pipe.transform(0)).toBe(formatPrice(0));
  });

  it('handles null, undefined and non-finite inputs safely', () => {
    expect(pipe.transform(null)).toBe(formatPrice(0));
    expect(pipe.transform(undefined)).toBe(formatPrice(0));
    expect(pipe.transform(Number.NaN)).toBe(formatPrice(0));
  });
});
