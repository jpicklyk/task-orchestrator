# Feature: loyalty discount at checkout

Goal: a customer with a loyalty tier pays less at checkout and sees the saving on the receipt.

## Story 1: discount lookup
- AC1: `loyaltyDiscount(customer)` returns the discount of the tier: gold 10 percent, silver 5 percent, otherwise none.
Record: records/story-1.md

## Story 2: checkout applies the discount
- AC1: `checkoutTotal(cart, customer)` is the subtotal reduced by the customer's discount.
- AC2: a customer without a tier pays the subtotal.
Record: records/story-2.md

## Story 3: receipt line
- AC1: `receiptLine(saving)` renders the saving in dollars.
Record: records/story-3.md
