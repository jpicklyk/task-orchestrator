# shippingFee

`shippingFee({ subtotalCents, weightGrams, express })` returns the shipping fee of an order in cents.

1. An order with a subtotal of 5000 cents or more ships free: no base fee and no weight surcharge.
2. Otherwise the base fee is 500 cents.
3. Every started kilogram above the first adds 100 cents (1001 g adds 100).
4. Express delivery adds 900 cents, also to an order that ships free.
5. A negative subtotal or weight is rejected with a `RangeError`.
