# Feature: refund on cancelling

Request, in the owner's words: "When a member cancels in the middle of a month, give them back the money for the days
they have left. They still have the gym on the day they cancel, so that day is not refunded. Tell them the amount."

Goal: a member who cancels gets back what they paid for days they cannot use.

## Story 1: the amount
- AC1: `refundCents(priceCents, day, daysInMonth)` returns the price for the days from the cancelling day to the end of
  the month, rounded to the cent. Example: 3000 cents, cancelled on day 21 of 30, refunds 1000.
Record: records/story-1.md

## Story 2: cancelling
- AC1: `cancel(member, day, daysInMonth, bank)` sends the refund to the bank at once and returns the amount.
Record: records/story-2.md
